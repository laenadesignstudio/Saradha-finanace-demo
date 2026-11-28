import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { parse as parseCookies, serialize as serializeCookie } from 'cookie';
import { createClient } from '@supabase/supabase-js';
import { transaction } from './db.js';
import { AppError, requireCondition, requireRole } from './errors.js';
import { integer, mobileNumber, text } from './validation.js';
import { audit, visibleCustomer, saveCustomer as saveCustomerRecord } from './domain.js';
import { TwilioVerify } from './twilio.js';
import { cleanupMobileChanges } from './mobile-change.js';

const scrypt = promisify(scryptCallback);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const randomToken = () => randomBytes(32).toString('hex');
const cookieName = space => `sf_session_${space}`;
const validSpace = value => ['admin', 'employee', 'user'].includes(value);
const safeUser = user => ({ id: user.id, username: user.username, display_name: user.display_name, role: user.role, customer_id: user.customer_id, active: user.active, session_version: user.session_version ?? user.current_version, must_change_password: !!user.must_change_password });

function equalSecret(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

function passwordValue(value) {
  const password = String(value ?? '');
  requireCondition(password.length >= 12 && Buffer.byteLength(password) <= 128, 422, 'Use a password of 12–128 bytes.');
  return password;
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${salt}$${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [, salt, hash] = String(stored || '').split('$');
  if (!salt || !hash) {
    await scrypt(String(password), 'unavailable-account', 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    return false;
  }
  const key = await scrypt(String(password), salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return equalSecret(key.toString('hex'), hash);
}

export class AuthService {
  constructor(pool, config) {
    this.pool = pool;
    this.config = config;
    this.twilio = new TwilioVerify(pool,config);
  }

  provider(service = false) {
    return createClient(this.config.supabaseUrl, service ? this.config.supabaseServiceKey : this.config.supabaseAnonKey,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(15000) }) } });
  }

  seal(value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.config.encryptionKey, iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('base64')].join('.');
  }

  unseal(value) {
    const [iv, tag, encrypted] = value.split('.');
    const decipher = createDecipheriv('aes-256-gcm', this.config.encryptionKey, Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]).toString('utf8'));
  }

  cookie(response, name, value, seconds = 8 * 3600) {
    response.append('Set-Cookie', serializeCookie(name, value, { httpOnly: true, sameSite: 'strict', secure: this.config.production, path: '/', maxAge: seconds }));
  }

  async limit(kind, identity, ip, maximum = 5, seconds = 900) {
    const key = sha256(`${kind}|${identity}|${ip}`);
    return transaction(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
      const count = (await client.query("SELECT count(*)::int n FROM saradha_private.auth_attempts WHERE attempt_key=$1 AND created_at>now()-($2*interval '1 second')", [key, seconds])).rows[0].n;
      requireCondition(count < maximum, 429, 'Too many attempts. Please wait before trying again.');
      await client.query('INSERT INTO saradha_private.auth_attempts(attempt_key) VALUES($1)', [key]);
      await client.query("DELETE FROM saradha_private.auth_attempts WHERE attempt_key=$1 AND created_at<now()-interval '1 day'", [key]);
      return key;
    });
  }

  async makeSession(response, user, providerTokens = null) {
    const token = randomToken();
    const csrf = randomToken();
    const mfa = this.config.authMode === 'local' || user.role !== 'admin';
    await this.pool.query(`INSERT INTO saradha_private.sessions(token_hash,user_id,csrf_token,session_version,provider_tokens,mfa_verified,expires_at,absolute_expires_at)
      VALUES($1,$2,$3,$4,$5,$6,now()+interval '30 minutes',now()+interval '8 hours')`,
    [sha256(token), user.id, csrf, user.session_version, providerTokens ? this.seal(providerTokens) : null, mfa]);
    this.cookie(response, cookieName(user.role), token);
    return { user: safeUser(user), csrf, mfaRequired: !mfa };
  }

  async session(request, space, allowMfa = false, allowPasswordChange = false) {
    requireCondition(validSpace(space), 422, 'Choose a valid portal.');
    const token = parseCookies(request.headers.cookie || '')[cookieName(space)];
    requireCondition(token && /^[a-f0-9]{64}$/.test(token), 401, 'Sign in to continue.');
    const tokenHash = sha256(token);
    const result = (await this.pool.query(`SELECT s.*,p.id,p.username,p.display_name,p.role,p.customer_id,p.active,p.deleted_at,p.auth_user_id,p.must_change_password,p.temporary_password_expires_at,p.session_version current_version,c.deleted_at customer_deleted_at
      FROM saradha_private.sessions s JOIN profiles p ON p.id=s.user_id LEFT JOIN customers c ON c.id=p.customer_id WHERE s.token_hash=$1`, [tokenHash])).rows[0];
    requireCondition(result && result.active && !result.deleted_at && !result.customer_deleted_at && result.role === space && result.current_version === result.session_version
      && new Date(result.expires_at) > new Date() && new Date(result.absolute_expires_at) > new Date(), 401, 'Your session expired. Sign in again.');
    if (this.config.authMode === 'supabase') {
      requireCondition(result.provider_tokens, 401, 'Sign in using the configured authentication service.');
      const tokens = await transaction(this.pool, async client => {
        const locked = (await client.query('SELECT provider_tokens FROM saradha_private.sessions WHERE token_hash=$1 FOR UPDATE', [tokenHash])).rows[0];
        requireCondition(locked?.provider_tokens, 401, 'Sign in again.');
        let current = this.unseal(locked.provider_tokens);
        if (current.expires_at * 1000 < Date.now() + 30000) {
          const { data, error } = await this.provider().auth.refreshSession({ refresh_token: current.refresh_token });
          requireCondition(!error && data.session, 401, 'Your session expired. Sign in again.');
          current = data.session;
          await client.query('UPDATE saradha_private.sessions SET provider_tokens=$1 WHERE token_hash=$2', [this.seal(current), tokenHash]);
        }
        return current;
      });
      const { data, error } = await this.provider().auth.getUser(tokens.access_token);
      requireCondition(!error && data.user?.id === result.auth_user_id, 401, 'Your account session is unavailable.');
      const claims = JSON.parse(Buffer.from(tokens.access_token.split('.')[1], 'base64url').toString());
      result.mfa_verified = result.role !== 'admin' || claims.aal === 'aal2';
      result.providerSession = tokens;
    }
    requireCondition(!result.must_change_password || (result.temporary_password_expires_at && new Date(result.temporary_password_expires_at)>new Date()),401,'Temporary password expired. Ask Admin to reset it again.');
    if (!allowMfa && !allowPasswordChange) requireCondition(!result.must_change_password,423,'Change your temporary password before opening the employee portal.');
    if (!allowMfa) requireCondition(result.mfa_verified, 428, 'Complete administrator two-factor verification.');
    await this.pool.query("UPDATE saradha_private.sessions SET expires_at=LEAST(absolute_expires_at,now()+interval '30 minutes') WHERE token_hash=$1", [tokenHash]);
    return { user: safeUser(result), csrf: result.csrf_token, tokenHash, providerSession: result.providerSession, mfaRequired: !result.mfa_verified };
  }

  checkCsrf(request, session) {
    requireCondition(equalSecret(request.headers['x-csrf-token'] || '', session.csrf), 419, 'Reload the page before trying again.');
  }

  async login(request, response, input) {
    const space = String(input.space);
    requireCondition(['admin', 'employee'].includes(space), 422, 'Customers sign in with a mobile OTP.');
    const username = text(input.username, 'username', 100).toLowerCase();
    const password = typeof input.password === 'string' ? input.password : '';
    requireCondition(password.length > 0 && password.length <= 128, 422, 'Enter a password of up to 128 characters.');
    const key = await this.limit('password', username, request.ip);
    await this.limit('password-ip', '', request.ip, 50);
    const user = (await this.pool.query('SELECT p.*,c.password_hash FROM profiles p LEFT JOIN saradha_private.credentials c ON c.user_id=p.id WHERE p.username=$1', [username])).rows[0];
    let tokens = null;
    if (this.config.authMode === 'local') {
      const valid = await verifyPassword(password, user?.password_hash);
      requireCondition(valid && user?.active && !user.deleted_at && user.role === space, 401, 'Incorrect sign-in details for this portal.');
    } else {
      requireCondition(user?.active && !user.deleted_at && user.role === space && user.login_email, 401, 'Incorrect sign-in details for this portal.');
      const { data, error } = await this.provider().auth.signInWithPassword({ email: user.login_email, password });
      requireCondition(!error && data.user?.id === user.auth_user_id && data.session, 401, 'Incorrect sign-in details for this portal.');
      tokens = data.session;
    }
    requireCondition(!user.must_change_password || (user.temporary_password_expires_at && new Date(user.temporary_password_expires_at)>new Date()),401,'Temporary password expired. Ask Admin to reset it again.');
    await this.pool.query('DELETE FROM saradha_private.auth_attempts WHERE attempt_key=$1', [key]);
    await audit(this.pool, user, 'account.signed_in', `${space} portal`);
    return this.makeSession(response, user, tokens);
  }

  async requestOtp(request, response, input) {
    const phone = mobileNumber(input.mobile, this.config.authMode === 'local');
    await this.limit('otp-phone', phone, request.ip, 3, 900);
    await this.limit('otp-ip', '', request.ip, 20, 900);
    await this.limit('otp-resend', phone, '', 1, 60);
    await this.retireExpiredCustomers({ phone });
    const users = (await this.pool.query("SELECT p.*,c.phone FROM profiles p JOIN customers c ON c.id=p.customer_id WHERE c.phone=$1 AND c.deleted_at IS NULL AND p.deleted_at IS NULL AND p.role='user' AND p.active", [phone])).rows;
    const challenge = randomToken();
    this.cookie(response, 'sf_otp', challenge, 300);
    if (users.length !== 1) return { status: this.config.authMode === 'local' ? 'mobileUnknown' : 'ok', mobile: phone.slice(3) };
    const user = users[0];
    const code = String(randomInt(0, 1000000)).padStart(6, '0');
    const sms = this.config.smsProvider==='twilio' ? await this.twilio.send(phone) : null;
    const otpProvider=this.config.authMode==='supabase'?'supabase':sms?'twilio':'local';
    if (this.config.authMode === 'supabase') {
      const sent = await this.provider().auth.signInWithOtp({ phone, options: { shouldCreateUser: false } });
      requireCondition(!sent.error, 503, 'The OTP could not be sent. Please try again later.');
    }
    const hash = createHmac('sha256', this.config.encryptionKey).update(`${challenge}|${code}`).digest('hex');
    await transaction(this.pool, async client => {
      await client.query('SELECT id FROM profiles WHERE id=$1 FOR UPDATE', [user.id]);
      await client.query('UPDATE saradha_private.otp_challenges SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL', [user.id]);
      await client.query("INSERT INTO saradha_private.otp_challenges(token_hash,user_id,phone,code_hash,otp_provider,verification_sid,verification_service_sid,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '5 minutes')", [sha256(challenge), user.id, phone, hash,otpProvider,sms?.sid||null,sms?.service||null]);
    });
    return { status: 'ok', mobile: phone.slice(3), ...(this.config.authMode === 'local' && !sms ? { code } : {}) };
  }

  async verifyOtp(request, response, input) {
    const token = parseCookies(request.headers.cookie || '').sf_otp || '';
    const code = String(input.code ?? '').replace(/[௦-௯]/g, digit => String(digit.charCodeAt(0) - 0x0be6));
    requireCondition(/^\d{6}$/.test(code) && /^[a-f0-9]{64}$/.test(token), 401, 'Enter the current six-digit OTP.');
    await this.limit('otp-verify-ip', '', request.ip, 30);
    const result = await transaction(this.pool, async client => {
      const challenge = (await client.query(`SELECT o.*,p.*,o.phone challenge_phone,c.phone current_phone,c.deleted_at customer_deleted_at,o.expires_at challenge_expires,o.user_id challenge_user
        FROM saradha_private.otp_challenges o JOIN profiles p ON p.id=o.user_id JOIN customers c ON c.id=p.customer_id
        WHERE o.token_hash=$1 FOR UPDATE OF o`, [sha256(token)])).rows[0];
      if (!challenge || challenge.consumed_at || challenge.attempts >= 5 || new Date(challenge.challenge_expires) <= new Date()
          || !challenge.active || challenge.deleted_at || challenge.customer_deleted_at || challenge.role !== 'user' || challenge.current_phone !== challenge.challenge_phone) return null;
      let tokens = null;
      let valid = false;
      const expectedProvider=this.config.authMode==='supabase'?'supabase':this.config.smsProvider==='twilio'?'twilio':'local';
      if(challenge.otp_provider!=='legacy' && challenge.otp_provider!==expectedProvider) return null;
      if(challenge.otp_provider==='legacy' && expectedProvider==='twilio') return null;
      if (expectedProvider==='twilio') valid=await this.twilio.check(challenge.verification_sid,challenge.verification_service_sid,challenge.challenge_phone,code);
      else if (this.config.authMode === 'local') {
        valid = equalSecret(challenge.code_hash, createHmac('sha256', this.config.encryptionKey).update(`${token}|${code}`).digest('hex'));
      } else {
        const { data, error } = await this.provider().auth.verifyOtp({ phone: challenge.challenge_phone, token: code, type: 'sms' });
        valid = !error && data.user?.id === challenge.auth_user_id && Boolean(data.session);
        tokens = data.session;
      }
      // Commit failed-attempt counters as well as successful consumption.
      await client.query('UPDATE saradha_private.otp_challenges SET attempts=attempts+1,consumed_at=CASE WHEN $1 THEN now() ELSE consumed_at END WHERE token_hash=$2', [valid, sha256(token)]);
      if (!valid) return null;
      await audit(client, challenge, 'account.signed_in', 'Customer OTP');
      return { user: challenge, tokens };
    });
    requireCondition(result, 401, 'OTP is invalid or expired. Request a new code.');
    this.cookie(response, 'sf_otp', '', 0);
    return this.makeSession(response, result.user, result.tokens);
  }

  async logout(request, response, session) {
    await this.pool.query('DELETE FROM saradha_private.sessions WHERE token_hash=$1', [session.tokenHash]);
    this.cookie(response, cookieName(session.user.role), '', 0);
    return { signedOut: true };
  }

  async provision(input, customer = null) {
    const username = text(input.username, 'username', 100).toLowerCase();
    requireCondition(/^[a-z0-9][a-z0-9._@+-]{2,99}$/.test(username), 422, 'Use a username of 3–100 letters, numbers, dots or underscores.');
    const displayName = text(input.display_name, 'display name', 100);
    const password = customer ? randomToken() : passwordValue(input.password);
    const email = customer ? null : text(input.email || (username.includes('@') ? username : ''), 'staff email', 254, this.config.authMode === 'supabase').toLowerCase();
    if (email) requireCondition(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 422, 'Enter a valid staff email.');
    let remoteId = null;
    if (this.config.authMode === 'supabase') {
      const { data, error } = await this.provider(true).auth.admin.createUser(customer
        ? { phone: customer.phone, phone_confirm: true, user_metadata: { display_name: displayName } }
        : { email, password, email_confirm: true, user_metadata: { display_name: displayName } });
      requireCondition(!error && data.user, 409, 'The authentication account could not be created. Check whether its email or phone is already registered.');
      remoteId = data.user.id;
    }
    return { username, displayName, passwordHash: customer || this.config.authMode !== 'local' ? null : await hashPassword(password), email, remoteId };
  }

  async discardRemote(remoteId) {
    if (remoteId) {
      const result = await this.provider(true).auth.admin.deleteUser(remoteId);
      if (result.error) console.error('Authentication provisioning cleanup requires review.');
    }
  }

  async setupAdmin(input) {
    requireCondition(this.config.setupKey.length >= 32 && equalSecret(input.setup_key, this.config.setupKey), 403, 'The installation key is incorrect.');
    requireCondition(input.password === input.confirm_password, 422, 'Passwords do not match.');
    requireCondition(!(await this.pool.query('SELECT initialized FROM settings WHERE id=1')).rows[0].initialized, 409, 'Installation is already complete.');
    const account = await this.provision(input);
    try {
      return await transaction(this.pool, async client => {
        const current = (await client.query('SELECT initialized FROM settings WHERE id=1 FOR UPDATE')).rows[0];
        requireCondition(!current.initialized, 409, 'Installation is already complete.');
        const user = (await client.query(`INSERT INTO profiles(username,display_name,role,login_email,auth_user_id)
          VALUES($1,$2,'admin',$3,COALESCE($4::uuid,gen_random_uuid())) RETURNING *`, [account.username, account.displayName, account.email, account.remoteId])).rows[0];
        if (account.passwordHash) await client.query('INSERT INTO saradha_private.credentials(user_id,password_hash) VALUES($1,$2)', [user.id, account.passwordHash]);
        await client.query('UPDATE settings SET initialized=true WHERE id=1');
        await audit(client, user, 'installation.completed', 'Administrator created');
        return { id: user.id };
      });
    } catch (error) {
      await this.discardRemote(account.remoteId);
      throw error;
    }
  }

  async retireExpiredCustomers({ phone = null, force = false } = {}) {
    // Database serialization prevents a new login racing retirement of the old identity.
    await cleanupMobileChanges(this,force);
    return transaction(this.pool, async client => {
      await client.query("DELETE FROM saradha_private.auth_attempts WHERE created_at<now()-interval '1 day'");
      const records = (await client.query(`SELECT * FROM customers
        WHERE deleted_at<=now()-interval '30 days' AND phone_released_at IS NULL
          AND NOT EXISTS(SELECT 1 FROM loans l LEFT JOIN installments i ON i.loan_id=l.id WHERE l.customer_id=customers.id
            GROUP BY l.id HAVING count(i.id) FILTER(WHERE i.paid_payment_id IS NULL)>0 OR COALESCE(sum(i.amount_paise),0)<>l.principal_paise)
          AND ($1::text IS NULL OR phone=$1)
          AND ($2 OR cleanup_failed_at IS NULL OR cleanup_failed_at<=now()-interval '5 minutes')
        ORDER BY deleted_at,id LIMIT 25 FOR UPDATE`, [phone, force])).rows;
      let retired = 0, pending = 0;
      for (const customer of records) {
        const profile = (await client.query("SELECT * FROM profiles WHERE customer_id=$1 AND role='user' FOR UPDATE", [customer.id])).rows[0];
        if (profile && this.config.authMode === 'supabase') {
          let timer;
          try {
            const result = await Promise.race([
              this.provider(true).auth.admin.deleteUser(profile.auth_user_id),
              new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Provider cleanup timed out')), 15000); timer.unref(); }),
            ]);
            // Retrying after a crash can encounter an identity already deleted by the first attempt.
            if (result.error && result.error.status !== 404 && result.error.code !== 'user_not_found') throw result.error;
          } catch {
            await client.query('UPDATE customers SET cleanup_failed_at=now() WHERE id=$1', [customer.id]);
            pending++;
            continue;
          } finally { clearTimeout(timer); }
        }
        if (profile) {
          await client.query('DELETE FROM saradha_private.sessions WHERE user_id=$1', [profile.id]);
          await client.query('DELETE FROM saradha_private.otp_challenges WHERE user_id=$1', [profile.id]);
          await client.query('DELETE FROM saradha_private.credentials WHERE user_id=$1', [profile.id]);
          await client.query(`UPDATE audit_log SET detail=$1 WHERE detail IN ($2,$3,$4)`, [
            `Retired customer / CUST-${customer.id}`, `user / ${profile.username}`, `${profile.username} / enabled`, `${profile.username} / disabled`,
          ]);
          await client.query(`UPDATE profiles SET active=false,session_version=session_version+1,
            username=$1,display_name=$2,login_email=NULL,auth_user_id=gen_random_uuid(),deleted_at=COALESCE(deleted_at,$3),deleted_by=$4 WHERE id=$5`,
            [`retired.customer.${profile.id}.${randomBytes(6).toString('hex')}`, `Deleted customer #${customer.id}`, customer.deleted_at, customer.deleted_by, profile.id]);
        }
        await client.query(`UPDATE customers SET name=$1,phone='',address='',identity_reference='',phone_released_at=now(),cleanup_failed_at=NULL WHERE id=$2`,
          [`Deleted customer #${customer.id}`, customer.id]);
        await audit(client, { id: customer.deleted_by || customer.created_by }, 'customer.retired', `CUST-${customer.id} / Contact details removed; login retired`);
        retired++;
      }
      const pendingLogins=(await client.query('SELECT count(*)::int count FROM saradha_private.auth_cleanup')).rows[0].count;
      return { retired, pending, pending_logins:pendingLogins };
    }, true);
  }

  async runRetention(actor) {
    requireRole(actor, 'admin');
    return this.retireExpiredCustomers({ force: true });
  }

  async saveCustomer(actor, input) {
    requireRole(actor, 'admin', 'employee');
    await this.retireExpiredCustomers({ phone: mobileNumber(input.phone) });
    let remoteId = null;
    try {
      return await saveCustomerRecord(this.pool, actor, input, async (client, customer) => {
        const existing = (await client.query('SELECT id,role,active FROM profiles WHERE customer_id=$1', [customer.id])).rows[0];
        const duplicate = await client.query(`SELECT c.id FROM customers c LEFT JOIN profiles p ON p.customer_id=c.id
          WHERE c.phone=$1 AND c.id<>$2 AND ((p.role='user' AND p.active) OR (c.deleted_at IS NOT NULL AND c.phone_released_at IS NULL))`, [customer.phone, customer.id]);
        requireCondition(!duplicate.rowCount, 409, 'This mobile number already has a customer login. Use a different mobile number.');
        // Editing an existing customer must never re-enable an account disabled by Admin.
        if (existing) return;
        const account = await this.provision({
          username: `customer.${customer.id}.${randomBytes(6).toString('hex')}`,
          display_name: customer.name.slice(0, 100),
        }, customer);
        remoteId = account.remoteId;
        await client.query(`INSERT INTO profiles(username,display_name,role,auth_user_id,customer_id)
          VALUES($1,$2,'user',COALESCE($3::uuid,gen_random_uuid()),$4)`, [account.username, account.displayName, remoteId, customer.id]);
        await audit(client, actor, 'account.created', `Customer OTP login / CUST-${customer.id}`);
      });
    } catch (error) {
      await this.discardRemote(remoteId);
      throw error;
    }
  }

  async createAccount(actor, input) {
    requireRole(actor, 'admin');
    requireCondition(['employee', 'user'].includes(input.role), 422, 'Choose an employee or customer account.');
    const customer = input.role === 'user' ? await visibleCustomer(this.pool, actor, input.customer_id) : null;
    const account = await this.provision(input, customer);
    try {
      return await transaction(this.pool, async client => {
        if (customer) {
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`customer-login:${customer.phone}`]);
          await visibleCustomer(client, actor, customer.id, true);
          const duplicate = await client.query(`SELECT c.id FROM customers c LEFT JOIN profiles p ON p.customer_id=c.id
            WHERE p.customer_id=$1 OR (c.phone=$2 AND ((p.role='user' AND p.active) OR (c.deleted_at IS NOT NULL AND c.phone_released_at IS NULL)))`, [customer.id, customer.phone]);
          requireCondition(!duplicate.rowCount, 409, 'This customer or mobile number already has a customer login.');
        }
        const user = (await client.query(`INSERT INTO profiles(username,display_name,role,login_email,auth_user_id,customer_id)
          VALUES($1,$2,$3,$4,COALESCE($5::uuid,gen_random_uuid()),$6) RETURNING id`, [account.username, account.displayName, input.role, account.email, account.remoteId, customer?.id || null])).rows[0];
        if (account.passwordHash) await client.query('INSERT INTO saradha_private.credentials(user_id,password_hash) VALUES($1,$2)', [user.id, account.passwordHash]);
        await audit(client, actor, 'account.created', `${input.role} / ${account.username}`);
        return user;
      });
    } catch (error) {
      await this.discardRemote(account.remoteId);
      throw error;
    }
  }

  async changeAccount(actor, input) {
    requireRole(actor, 'admin');
    const id = integer(input.id, 'account');
    const active = input.active === true || input.active === 1 || input.active === '1';
    requireCondition([true, false, 0, 1, '0', '1'].includes(input.active), 422, 'Choose an account status.');
    return transaction(this.pool, async client => {
      const user = (await client.query('SELECT * FROM profiles WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
      requireCondition(user, 404, 'Account not found.');
      requireCondition(user.role !== 'admin', 403, 'The owner account cannot be disabled here.');
      if (active && user.role === 'user') {
        const duplicates = await client.query(`SELECT p.id FROM profiles p JOIN customers c ON c.id=p.customer_id
          WHERE p.active AND p.role='user' AND p.id<>$1 AND c.phone=(SELECT phone FROM customers WHERE id=$2)`, [id, user.customer_id]);
        requireCondition(!duplicates.rowCount, 409, 'This mobile number already belongs to an active customer login.');
      }
      await client.query('UPDATE profiles SET active=$1,session_version=session_version+1 WHERE id=$2', [active, id]);
      await client.query('DELETE FROM saradha_private.sessions WHERE user_id=$1', [id]);
      await audit(client, actor, 'account.updated', `${user.username} / ${active ? 'enabled' : 'disabled'}`);
      return { id };
    });
  }

  async resetEmployeePassword(actor,input) {
    requireRole(actor,'admin');
    const id=integer(input.id,'employee');
    requireCondition(input.identity_confirmed===true || input.identity_confirmed==='1',422,'Confirm that you verified the employee’s identity.');
    const reason=text(input.reason,'reset reason',300);
    requireCondition(reason.length>=5,422,'Enter a meaningful reset reason.');
    const temporary=passwordValue(input.temporary_password);
    requireCondition(temporary===input.confirm_password,422,'Temporary passwords do not match.');
    await this.limit('staff-reset-admin',String(actor.id),'',10,900);
    await this.limit('staff-reset-target',String(id),'',3,900);
    const nextHash=this.config.authMode==='local'?await hashPassword(temporary):null;
    // Commit the restriction first: an uncertain provider response must never leave full access enabled.
    const version=await transaction(this.pool,async client=>{
      const user=(await client.query("SELECT p.*,c.password_hash FROM profiles p LEFT JOIN saradha_private.credentials c ON c.user_id=p.id WHERE p.id=$1 FOR UPDATE OF p",[id])).rows[0];
      requireCondition(user?.role==='employee' && user.active && !user.deleted_at,409,'Choose an active employee account.');
      if(this.config.authMode==='local') requireCondition(!await verifyPassword(temporary,user.password_hash),422,'Use a different temporary password.');
      await client.query("UPDATE profiles SET must_change_password=true,temporary_password_expires_at=now(),session_version=session_version+1 WHERE id=$1",[id]);
      await client.query('DELETE FROM saradha_private.sessions WHERE user_id=$1',[id]);
      await audit(client,actor,'employee.password_reset_requested',`STAFF-${id} / ${reason}`);
      return user.session_version+1;
    },true);
    return transaction(this.pool,async client=>{
      const user=(await client.query('SELECT * FROM profiles WHERE id=$1 FOR UPDATE',[id])).rows[0];
      requireCondition(user?.role==='employee' && user.active && !user.deleted_at && user.session_version===version,409,'The account changed. Review it before resetting again.');
      if(this.config.authMode==='local') await client.query('UPDATE saradha_private.credentials SET password_hash=$1 WHERE user_id=$2',[nextHash,id]);
      else {
        const changed=await this.provider(true).auth.admin.updateUserById(user.auth_user_id,{password:temporary});
        requireCondition(!changed.error,503,'Password reset could not be confirmed. Account access remains restricted; retry the reset.');
      }
      const row=(await client.query("UPDATE profiles SET temporary_password_expires_at=now()+interval '30 minutes' WHERE id=$1 RETURNING temporary_password_expires_at",[id])).rows[0];
      await audit(client,actor,'employee.password_reset',`STAFF-${id} / Temporary password issued; change required`);
      return {id,expires_at:row.temporary_password_expires_at};
    },true);
  }

  async changePassword(actor, input) {
    requireRole(actor,'admin','employee');
    await this.limit('password-change',String(actor.id),'',10,900);
    const nextPassword=passwordValue(input.new_password);
    requireCondition(nextPassword===input.confirm_password,422,'New passwords do not match.');
    requireCondition(nextPassword!==input.current_password,422,'Choose a password different from your current or temporary password.');
    return transaction(this.pool,async client=>{
      const profile=(await client.query('SELECT p.*,c.password_hash FROM profiles p LEFT JOIN saradha_private.credentials c ON c.user_id=p.id WHERE p.id=$1 FOR UPDATE OF p',[actor.id])).rows[0];
      requireCondition(profile?.active && !profile.deleted_at && profile.session_version===actor.session_version,401,'Your account changed. Sign in again.');
      requireCondition(!profile.must_change_password || new Date(profile.temporary_password_expires_at)>new Date(),401,'Temporary password expired. Ask Admin to reset it again.');
      if(this.config.authMode==='local') {
        requireCondition(await verifyPassword(input.current_password,profile.password_hash),422,'Current password is incorrect.');
        await client.query('UPDATE saradha_private.credentials SET password_hash=$1 WHERE user_id=$2',[await hashPassword(nextPassword),actor.id]);
      } else {
        const result=await this.provider().auth.signInWithPassword({email:profile.login_email,password:String(input.current_password||'')});
        requireCondition(!result.error && result.data.user?.id===profile.auth_user_id,422,'Current password is incorrect.');
        const changed=await this.provider(true).auth.admin.updateUserById(profile.auth_user_id,{password:nextPassword});
        requireCondition(!changed.error,503,'The password could not be changed.');
      }
      await client.query('UPDATE profiles SET must_change_password=false,temporary_password_expires_at=NULL,session_version=session_version+1 WHERE id=$1',[actor.id]);
      await client.query('DELETE FROM saradha_private.sessions WHERE user_id=$1',[actor.id]);
      await audit(client,actor,'password.changed','Own password changed');
      return {signedOut:true};
    },true);
  }

  async mfaClient(session) {
    requireCondition(this.config.authMode === 'supabase' && session.user.role === 'admin', 403, 'Two-factor setup is available for the hosted administrator account.');
    const provider = this.provider();
    const result = await provider.auth.setSession({ access_token: session.providerSession.access_token, refresh_token: session.providerSession.refresh_token });
    requireCondition(!result.error, 401, 'Sign in again to configure two-factor verification.');
    return provider;
  }

  async mfaStatus(session) {
    const provider = await this.mfaClient(session);
    const { data, error } = await provider.auth.mfa.listFactors();
    requireCondition(!error, 503, 'Two-factor information is unavailable.');
    return { factors: (data.totp || []).filter(factor => factor.status === 'verified').map(factor => ({ id: factor.id, name: factor.friendly_name || 'Authenticator' })) };
  }

  async mfaEnroll(session) {
    const provider = await this.mfaClient(session);
    const { data, error } = await provider.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Saradha Finance admin' });
    requireCondition(!error, 503, 'Authenticator setup could not be started.');
    return { id: data.id, secret: data.totp.secret, qrCode: data.totp.qr_code };
  }

  async mfaVerify(session, input) {
    const provider = await this.mfaClient(session);
    const { data, error } = await provider.auth.mfa.challengeAndVerify({ factorId: text(input.factor_id, 'authenticator'), code: text(input.code, 'authenticator code', 6) });
    requireCondition(!error && data.access_token, 401, 'The authenticator code is incorrect.');
    const tokens = { ...data, expires_at: data.expires_at || Math.floor(Date.now() / 1000) + data.expires_in };
    await this.pool.query('UPDATE saradha_private.sessions SET provider_tokens=$1,mfa_verified=true WHERE token_hash=$2', [this.seal(tokens), session.tokenHash]);
    await audit(this.pool, session.user, 'account.mfa_verified', 'Administrator authenticator verified');
    return { verified: true };
  }
}
