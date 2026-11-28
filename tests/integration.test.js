import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { spawn } from 'node:child_process';
import { createPool, migrate } from '../server/db.js';
import { loadConfig } from '../server/config.js';
import { createApp } from '../server/app.js';
import { TwilioVerify } from '../server/twilio.js';
import { AuthService } from '../server/auth.js';
import { startMobileChange,verifyMobileChange,cleanupMobileChanges } from '../server/mobile-change.js';
import { exportFinancial, importFinancial } from '../server/backup.js';
import { dueDate, calendarDate } from '../server/validation.js';

const databaseUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
assert(databaseUrl && new URL(databaseUrl).pathname.endsWith('_test'), 'Use a dedicated PostgreSQL database whose name ends in _test.');
const config = loadConfig({ ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'test', AUTH_MODE: 'local',
  APP_ORIGIN: 'http://127.0.0.1:8080', TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('hex'), SETUP_KEY: randomBytes(32).toString('hex') });

class BrowserSession {
  constructor(origin) { this.origin = origin; this.cookies = new Map(); this.csrf = ''; }
  async call(method, path, body, csrf = true) {
    const response = await fetch(this.origin + path, { method, headers: {
      Origin: this.origin, 'Content-Type': 'application/json',
      Cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      ...(csrf ? { 'X-CSRF-Token': this.csrf } : {}),
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    for (const cookie of response.headers.getSetCookie()) {
      const [name, value] = cookie.split(';')[0].split('=');
      if (value) this.cookies.set(name, value); else this.cookies.delete(name);
    }
    const json = await response.json();
    if (json.data?.csrf) this.csrf = json.data.csrf;
    return { status: response.status, ...json, headers: response.headers };
  }
  get(path) { return this.call('GET', path); }
  post(path, body, csrf = true) { return this.call('POST', path, body, csrf); }
}

function success(result) {
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(result.ok, true);
  return result.data;
}

test('Saradha Finance PostgreSQL and HTTP integration', async t => {
  const controlPool = createPool(config);
  const testName = `saradha_${randomBytes(6).toString('hex')}_test`;
  const restoreName = `${testName}_restore`;
  await controlPool.query(`CREATE DATABASE "${testName}"`);
  const isolatedUrl = new URL(config.databaseUrl);
  isolatedUrl.pathname = '/' + testName;
  config.databaseUrl = isolatedUrl.toString();
  const pool = createPool(config);
  await pool.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$");
  await migrate(pool);
  await migrate(pool);
  const server = createApp(pool, config).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  config.origin = `http://127.0.0.1:${server.address().port}`;
  const admin = new BrowserSession(config.origin);
  const employee = new BrowserSession(config.origin);
  const otherEmployee = new BrowserSession(config.origin);
  const customer = new BrowserSession(config.origin);
  const stranger = new BrowserSession(config.origin);
  const password = 'Local-test-password-2026!';
  let defaults, employeeId, otherEmployeeId, customerId, otherCustomerId, loanId, paymentId, closureId, firstInstallment;
  try {
    await t.test('Unauthenticated requests and cross-origin writes are refused', async () => {
      assert.equal((await stranger.get('/api/admin/bootstrap')).status, 401);
      const response = await fetch(config.origin + '/api/auth/setup', { method: 'POST', headers: { Origin: 'https://other.invalid', 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(response.status, 403);
    });
    await t.test('One-time installation and hashed staff password', async () => {
      assert.equal((await admin.post('/api/auth/setup', { setup_key: 'wrong' })).status, 403);
      success(await admin.post('/api/auth/setup', { setup_key: config.setupKey, username: 'owner', display_name: 'Local owner', password, confirm_password: password }));
      assert.equal((await admin.post('/api/auth/setup', { setup_key: config.setupKey, username: 'owner2', display_name: 'Other', password, confirm_password: password })).status, 409);
      const stored = (await pool.query('SELECT password_hash FROM saradha_private.credentials')).rows[0].password_hash;
      assert(stored.startsWith('scrypt$') && !stored.includes(password));
      const login = success(await admin.post('/api/auth/login', { space: 'admin', username: 'owner', password }));
      assert.equal(login.mfaRequired, false);
      assert(!JSON.stringify(login).includes('password_hash'));
      const cookie = admin.cookies.get('sf_session_admin');
      assert(cookie && cookie.length === 64);
      assert.equal((await pool.query('SELECT token_hash FROM saradha_private.sessions')).rows[0].token_hash.includes(cookie), false);
    });
    await t.test('Staff credentials are restricted to their own portal', async () => {
      assert.equal((await stranger.post('/api/auth/login', { space: 'employee', username: 'owner', password })).status, 401);
      assert.equal((await stranger.post('/api/auth/login', { space: 'admin', username: "' OR 1=1 --", password })).status, 401);
    });
    await t.test('CSRF protection is required for authenticated writes', async () => {
      assert.equal((await admin.post('/api/admin/customer', { name: 'Rejected', phone: '9000000000' }, false)).status, 419);
      assert.equal((await pool.query('SELECT count(*) n FROM customers')).rows[0].n, 0);
    });
    await t.test('Admin creates employees, assigned customers and passwordless customer access', async () => {
      defaults = success(await admin.get('/api/admin/bootstrap')).settings;
      employeeId = success(await admin.post('/api/admin/account', { role: 'employee', username: 'collector.a', display_name: 'Collector A', password })).id;
      otherEmployeeId = success(await admin.post('/api/admin/account', { role: 'employee', username: 'collector.b', display_name: 'Collector B', password })).id;
      customerId = success(await admin.post('/api/admin/customer', { name: 'மீரா செல்வன்', phone: '9000000001', address: 'Test address', assigned_employee_id: employeeId })).id;
      otherCustomerId = success(await admin.post('/api/admin/customer', { name: 'Other customer', phone: '9000000002', assigned_employee_id: otherEmployeeId })).id;
      const account = (await pool.query('SELECT * FROM profiles WHERE customer_id=$1', [customerId])).rows[0];
      assert.equal(account.role, 'user');
      assert.equal(account.active, true);
      assert.equal((await pool.query('SELECT count(*) n FROM saradha_private.credentials WHERE user_id=$1', [account.id])).rows[0].n, 0);
      assert.equal((await admin.post('/api/admin/account', { role: 'user', username: 'duplicate.customer', display_name: 'Duplicate', customer_id: customerId })).status, 409);
      success(await employee.post('/api/auth/login', { space: 'employee', username: 'collector.a', password }));
      success(await otherEmployee.post('/api/auth/login', { space: 'employee', username: 'collector.b', password }));
      assert.equal(success(await employee.get('/api/employee/bootstrap')).customers.length, 1);
    });
    await t.test('Loan payout, instalment dates and rounding use stored rules', async () => {
      loanId = success(await admin.post('/api/admin/loan', { customer_id: customerId, amount: '50000', start_date: '2026-11-30' })).id;
      const loan = success(await admin.get(`/api/admin/loan?id=${loanId}`));
      assert.equal(loan.deduction_paise, 800000);
      assert.equal(loan.disbursed_paise, 4200000);
      assert.equal(loan.schedule.length, 10);
      assert.equal(loan.schedule[0].due_date, '2026-12-05');
      assert.equal(loan.schedule.at(-1).due_date, '2027-09-05');
      assert.equal(loan.schedule.reduce((sum, entry) => sum + entry.amount_paise, 0), loan.principal_paise);
      firstInstallment = loan.schedule[0];
      assert.equal(dueDate('2026-12-31', 1, 5), '2027-01-05');
      assert.equal(calendarDate('2028-02-29'), '2028-02-29');
      assert.throws(() => calendarDate('2026-02-29'));
      assert.equal((await admin.post('/api/admin/loan', { customer_id: customerId, amount: '5100', start_date: '2026-11-30' })).status, 422);
    });
    await t.test('Employee ownership and role permissions are enforced by the server', async () => {
      assert.equal((await otherEmployee.get(`/api/employee/loan?id=${loanId}`)).status, 404);
      assert.equal((await otherEmployee.post('/api/employee/customer', { id: customerId, name: 'Changed', phone: '9000000001' })).status, 404);
      assert.equal((await employee.post('/api/employee/loan', { customer_id: customerId, amount: '50000', start_date: '2026-11-30' })).status, 403);
      assert.equal((await employee.get('/api/employee/accounts')).status, 403);
      assert.equal((await employee.get('/api/employee/backup')).status, 403);
    });
    await t.test('Concurrent submissions create one payment and one receipt', async () => {
      const input = { loan_id: loanId, installment_id: firstInstallment.id, payment_date: '2026-12-05', mode: 'UPI', amount: '1' };
      const results = await Promise.all([employee.post('/api/employee/payment', input), employee.post('/api/employee/payment', input)]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
      const payment = results.find(result => result.status === 200).data;
      paymentId = payment.id;
      assert.equal(payment.amount_paise, 500000);
      assert.equal((await pool.query('SELECT count(*) n FROM payments WHERE loan_id=$1', [loanId])).rows[0].n, 1);
    });
    await t.test('Customer OTP is session-bound, single-use and has five-attempt protection', async () => {
      const challenge = success(await customer.post('/api/auth/otp/request', { mobile: '9000000001' }));
      assert.match(challenge.code, /^\d{6}$/);
      assert.equal((await stranger.post('/api/auth/otp/verify', { code: challenge.code })).status, 401);
      success(await customer.post('/api/auth/otp/verify', { code: challenge.code }));
      assert.equal((await customer.post('/api/auth/otp/verify', { code: challenge.code })).status, 401);
      const source = (await pool.query('SELECT code_hash FROM saradha_private.otp_challenges ORDER BY created_at DESC LIMIT 1')).rows[0];
      assert(!source.code_hash.includes(challenge.code));
      const customerState = success(await customer.get('/api/user/bootstrap'));
      assert.equal(customerState.loans.length, 1);
      assert.equal(customerState.loans[0].outstanding_paise, 4500000);
      assert.equal(customerState.payments[0].id, paymentId);
      const receipt = success(await customer.get(`/api/user/receipt?id=${paymentId}`));
      assert.equal(receipt.amount_paise, 500000);
      assert.deepEqual(receipt.installment_nos, [1]);
      assert.equal((await customer.post('/api/user/payment', { loan_id: loanId, installment_id: firstInstallment.id, mode: 'Cash' })).status, 403);
      assert.equal((await customer.get('/api/user/accounts')).status, 403);
    });
    await t.test('Database RLS also limits authenticated direct reads and blocks direct writes', async () => {
      const profile = (await pool.query("SELECT * FROM profiles WHERE customer_id=$1", [customerId])).rows[0];
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        await connection.query('SET LOCAL ROLE authenticated');
        await connection.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: profile.auth_user_id })]);
        const visible = (await connection.query('SELECT id FROM customers')).rows;
        assert.deepEqual(visible.map(row => row.id), [customerId]);
        assert.equal((await connection.query('SELECT count(*) n FROM audit_log')).rows[0].n, 0);
        await assert.rejects(connection.query('DELETE FROM customers WHERE id=$1', [customerId]));
      } finally {
        await connection.query('ROLLBACK');
        connection.release();
      }
    });
    await t.test('Business default changes preserve existing loan terms', async () => {
      const updated = { ...defaults, deduction_percent: '20', tenure_months: 3, due_day: 6, minimum_amount: '5000', increment_amount: '1000' };
      success(await admin.post('/api/admin/settings', updated));
      const old = success(await admin.get(`/api/admin/loan?id=${loanId}`));
      assert.equal(old.deduction_bps, 1600);
      assert.equal(old.schedule.length, 10);
      assert.equal(old.schedule[0].due_date, '2026-12-05');
      const next = success(await admin.post('/api/admin/loan', { customer_id: otherCustomerId, amount: '10000', start_date: '2026-11-19' }));
      const loan = success(await admin.get(`/api/admin/loan?id=${next.id}`));
      assert.deepEqual(loan.schedule.map(entry => entry.amount_paise), [333333, 333333, 333334]);
      assert.equal(loan.deduction_paise, 200000);
      assert.equal((await customer.get(`/api/user/loan?id=${next.id}`)).status, 404);
      success(await admin.post('/api/admin/settings', { ...defaults, deduction_percent: '16', minimum_amount: '5000', increment_amount: '1000' }));
    });
    await t.test('Early closure, void and subsequent payment preserve receipt allocations', async () => {
      assert.equal((await employee.post('/api/employee/foreclosure', { loan_id: loanId, payment_date: '2026-12-05', mode: 'Cash' })).status, 403);
      closureId = success(await admin.post('/api/admin/foreclosure', { loan_id: loanId, payment_date: '2026-12-05', mode: 'Cash' })).id;
      assert.equal(success(await customer.get(`/api/user/loan?id=${loanId}`)).status, 'COMPLETED');
      assert.equal((await admin.post('/api/admin/void', { id: closureId, reason: '' })).status, 422);
      success(await admin.post('/api/admin/void', { id: closureId, reason: 'Verification correction' }));
      const loan = success(await customer.get(`/api/user/loan?id=${loanId}`));
      assert.equal(loan.status, 'ACTIVE');
      assert.equal(loan.outstanding_paise, 4500000);
      const receipt = success(await admin.get(`/api/admin/receipt?id=${closureId}`));
      assert.equal(receipt.installment_nos.length, 9);
      assert(receipt.voided_at);
      assert.equal((await admin.post('/api/admin/void', { id: closureId, reason: 'Again' })).status, 409);
    });
    await t.test('Disabled accounts immediately lose their existing sessions', async () => {
      success(await admin.post('/api/admin/account-update', { id: otherEmployeeId, active: 0 }));
      assert.equal((await otherEmployee.get('/api/employee/bootstrap')).status, 401);
      assert.equal((await otherEmployee.post('/api/auth/login', { space: 'employee', username: 'collector.b', password })).status, 401);
      success(await admin.post('/api/admin/account-update', { id: otherEmployeeId, active: 1 }));
      assert.equal((await otherEmployee.get('/api/employee/bootstrap')).status, 401);
    });
    await t.test('Phone changes invalidate customer sessions and outstanding OTP challenges', async () => {
      const proof = success(await admin.post('/api/admin/mobile-change-request', {id:customerId,phone:'9000000003',reason:'Customer confirmed replacement number',identity_confirmed:'1'}));
      success(await admin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:proof.code}));
      assert.equal((await customer.get('/api/user/bootstrap')).status, 401);
      const challenge = success(await customer.post('/api/auth/otp/request', { mobile: '9000000003' }));
      const wrong = challenge.code === '000000' ? '111111' : '000000';
      for (let index = 0; index < 5; index++) assert.equal((await customer.post('/api/auth/otp/verify', { code: wrong })).status, 401);
      assert.equal((await customer.post('/api/auth/otp/verify', { code: challenge.code })).status, 401);
      assert.equal((await customer.post('/api/auth/otp/request', { mobile: '9000000003' })).status, 429);
    });
    await t.test('Financial export excludes authentication secrets and includes void history', async () => {
      const backup = success(await admin.get('/api/admin/backup'));
      assert.equal(backup.format, 'saradha-finance');
      assert(backup.receipts.some(payment => payment.id === closureId && payment.voided_at));
      const encoded = JSON.stringify(backup);
      for (const secret of ['password_hash', 'provider_tokens', 'csrf_token', 'token_hash']) assert(!encoded.includes(secret));
      assert.equal((await admin.post('/api/admin/import', { backup })).status, 409);
      const restoreUrl = new URL(databaseUrl);
      restoreUrl.pathname = '/' + restoreName;
      await pool.query(`CREATE DATABASE "${restoreName}"`);
      const restored = createPool({ ...config, databaseUrl: restoreUrl.toString() });
      try {
        await migrate(restored);
        const originalOwner = (await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
        const owner = (await restored.query("INSERT INTO profiles(username,display_name,role) VALUES('restore.owner','Restore owner','admin') RETURNING *")).rows[0];
        const invalid = structuredClone(backup);
        invalid.receipts[0].amount_paise += 1;
        await assert.rejects(importFinancial(restored, owner, { backup: invalid }));
        assert.equal((await restored.query('SELECT count(*) n FROM customers')).rows[0].n, 0);
        await importFinancial(restored, owner, { backup });
        const roundtrip = await exportFinancial(restored, owner);
        assert.equal(roundtrip.customers.length, backup.customers.length);
        assert.equal(roundtrip.loans.length, backup.loans.length);
        assert.equal(roundtrip.receipts.length, backup.receipts.length);
        assert.deepEqual(roundtrip.loans.map(loan => loan.id), backup.loans.map(loan => loan.id));
        assert.deepEqual(roundtrip.receipts.map(payment => payment.id), backup.receipts.map(payment => payment.id));
        assert.equal(roundtrip.loans.reduce((sum, loan) => sum + loan.outstanding_paise, 0), backup.loans.reduce((sum, loan) => sum + loan.outstanding_paise, 0));
        assert.equal(originalOwner.role, 'admin');
      } finally { await restored.end(); }
    });
    await t.test('Staff password changes revoke previous sessions', async () => {
      success(await employee.post('/api/employee/password', { current_password: password, new_password: 'Changed-test-password-2026!', confirm_password: 'Changed-test-password-2026!' }));
      assert.equal((await employee.get('/api/employee/bootstrap')).status, 401);
      assert.equal((await employee.post('/api/auth/login', { space: 'employee', username: 'collector.a', password })).status, 401);
      success(await employee.post('/api/auth/login', { space: 'employee', username: 'collector.a', password: 'Changed-test-password-2026!' }));
    });
    await t.test('Financial audit trail records creation, corrections and account changes', async () => {
      const actions = success(await admin.get('/api/admin/activity')).map(entry => entry.action);
      for (const expected of ['loan.created', 'payment.recorded', 'payment.voided', 'loan.closed', 'settings.updated', 'account.updated']) assert(actions.includes(expected));
      assert.equal((await pool.query('SELECT count(*) n FROM saradha_private.migrations')).rows[0].n, 8);
    });
    await t.test('Production configuration requires hosted authentication and HTTPS', () => {
      assert.throws(() => loadConfig({ ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'production', AUTH_MODE: 'local', APP_ORIGIN: 'https://example.invalid', TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('hex') }));
    });
    await t.test('Employee customer creation immediately enables OTP login scoped to that customer', async () => {
      const saved = success(await employee.post('/api/employee/customer', { name: 'Automatic login', phone: '9000000011' }));
      const profile = (await pool.query('SELECT * FROM profiles WHERE customer_id=$1', [saved.id])).rows[0];
      assert.equal(profile.role, 'user');
      assert.equal(profile.active, true);
      assert.equal((await pool.query('SELECT count(*) n FROM saradha_private.credentials WHERE user_id=$1', [profile.id])).rows[0].n, 0);
      const browser = new BrowserSession(config.origin);
      const otp = success(await browser.post('/api/auth/otp/request', { mobile: '9000000011' }));
      assert.match(otp.code, /^\d{6}$/);
      success(await browser.post('/api/auth/otp/verify', { code: otp.code }));
      const records = success(await browser.get('/api/user/bootstrap')).customers;
      assert.deepEqual(records.map(row => row.id), [saved.id]);
      assert.equal(records[0].assigned_employee_id, employeeId);
      assert.equal((await browser.post('/api/user/customer', { name: 'Forbidden', phone: '9000000099' })).status, 403);
      success(await admin.post('/api/admin/account-update', { id: profile.id, active: 0 }));
      success(await employee.post('/api/employee/customer', { id: saved.id, name: 'Renamed', phone: '9000000011' }));
      const profiles = (await pool.query('SELECT * FROM profiles WHERE customer_id=$1', [saved.id])).rows;
      assert.equal(profiles.length, 1);
      assert.equal(profiles[0].id, profile.id);
      assert.equal(profiles[0].active, false);
      assert.equal((await browser.get('/api/user/bootstrap')).status, 401);
    });
    await t.test('Concurrent customers with the same mobile cannot create ambiguous logins', async () => {
      const results = await Promise.all(['A', 'B'].map(name => admin.post('/api/admin/customer', { name, phone: '9000000012' })));
      assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
      const rows = (await pool.query("SELECT c.id FROM customers c JOIN profiles p ON p.customer_id=c.id WHERE c.phone='+919000000012'")).rows;
      assert.equal(rows.length, 1);
      assert.equal((await pool.query("SELECT count(*) n FROM customers WHERE phone='+919000000012'")).rows[0].n, 1);
      assert.equal((await admin.post('/api/admin/customer', { id: customerId, name: 'Conflict', phone: '9000000012' })).status, 409);
      assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1', [customerId])).rows[0].phone, '+919000000003');
    });
    await t.test('Saving a legacy customer creates its missing login without changing customer identity', async () => {
      const owner = (await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
      const legacy = (await pool.query("INSERT INTO customers(name,phone,created_by) VALUES('Legacy','+919000000013',$1) RETURNING id", [owner.id])).rows[0];
      success(await admin.post('/api/admin/customer', { id: legacy.id, name: 'Legacy', phone: '9000000013' }));
      assert.equal((await pool.query('SELECT count(*) n FROM profiles WHERE customer_id=$1', [legacy.id])).rows[0].n, 1);
      const browser = new BrowserSession(config.origin);
      const otp = success(await browser.post('/api/auth/otp/request', { mobile: '9000000013' }));
      success(await browser.post('/api/auth/otp/verify', { code: otp.code }));
      assert.equal(success(await browser.get('/api/user/bootstrap')).user.customer_id, legacy.id);
    });
    await t.test('Customer save rolls back if hosted identity provisioning or profile creation fails', async () => {
      const owner = (await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
      const auth = new AuthService(pool, { ...config, authMode: 'supabase' });
      auth.provider = () => ({ auth: { admin: { createUser: async () => ({ data: {}, error: new Error('Simulated provider failure') }) } } });
      await assert.rejects(auth.saveCustomer(owner, { name: 'Provider rollback', phone: '9000000014' }));
      assert.equal((await pool.query("SELECT count(*) n FROM customers WHERE phone='+919000000014'")).rows[0].n, 0);
      let deleted = null;
      const remoteId = '00000000-0000-4000-8000-000000000014';
      auth.provision = async () => ({ username: 'owner', displayName: 'Conflict', remoteId });
      auth.discardRemote = async id => { deleted = id; };
      await assert.rejects(auth.saveCustomer(owner, { name: 'Profile rollback', phone: '9000000014' }));
      assert.equal(deleted, remoteId);
      assert.equal((await pool.query("SELECT count(*) n FROM customers WHERE phone='+919000000014'")).rows[0].n, 0);
    });
    await t.test('Unknown local numbers show an actionable response without a blank OTP step', async () => {
      const browser = new BrowserSession(config.origin);
      const result = success(await browser.post('/api/auth/otp/request', { mobile: '9000000015' }));
      assert.equal(result.status, 'mobileUnknown');
      assert.equal(result.code, undefined);
    });
    await t.test('Admin-only Trash preserves linked financial records and enforces the restore window', async t => {
      const saved = success(await admin.post('/api/admin/customer', { name: 'Trash lifecycle', phone: '9000000021', assigned_employee_id: employeeId }));
      const liveLoan = success(await admin.post('/api/admin/loan', { customer_id: saved.id, amount: '10000', start_date: '2026-11-22' }));
      const separateLoan = success(await admin.post('/api/admin/loan', { customer_id: saved.id, amount: '10000', start_date: '2026-11-22' }));
      const schedule = success(await admin.get(`/api/admin/loan?id=${liveLoan.id}`)).schedule;
      const paid = success(await admin.post('/api/admin/payment', { loan_id: liveLoan.id, installment_id: schedule[0].id, mode: 'Cash' }));
      success(await admin.post('/api/admin/foreclosure', {loan_id:liveLoan.id,mode:'Cash'}));
      success(await admin.post('/api/admin/foreclosure', {loan_id:separateLoan.id,mode:'Cash'}));
      const browser = new BrowserSession(config.origin);
      const otp = success(await browser.post('/api/auth/otp/request', { mobile: '9000000021' }));
      success(await browser.post('/api/auth/otp/verify', { code: otp.code }));
      const profile = (await pool.query('SELECT * FROM profiles WHERE customer_id=$1', [saved.id])).rows[0];
      const assertRlsHidden = async loanOnly => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('SET LOCAL ROLE authenticated');
          await client.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: profile.auth_user_id })]);
          assert.equal((await client.query('SELECT count(*) n FROM loans WHERE id=$1', [liveLoan.id])).rows[0].n, 0);
          assert.equal((await client.query('SELECT count(*) n FROM installments WHERE loan_id=$1', [liveLoan.id])).rows[0].n, 0);
          assert.equal((await client.query('SELECT count(*) n FROM payments WHERE id=$1', [paid.id])).rows[0].n, 0);
          assert.equal((await client.query('SELECT count(*) n FROM payment_allocations WHERE payment_id=$1', [paid.id])).rows[0].n, 0);
          if (!loanOnly) assert.equal((await client.query('SELECT count(*) n FROM customers WHERE id=$1', [saved.id])).rows[0].n, 0);
        } finally { await client.query('ROLLBACK'); client.release(); }
      };
      await t.test('Employees and customers cannot list, delete or restore Trash', async () => {
        for (const session of [employee, browser]) {
          const space = session === employee ? 'employee' : 'user';
          assert.equal((await session.get(`/api/${space}/trash`)).status, 403);
          for (const kind of ['customer', 'loan', 'employee']) {
            assert.equal((await session.post(`/api/${space}/trash`, { kind, id: saved.id })).status, 403);
            assert.equal((await session.post(`/api/${space}/restore`, { kind, id: saved.id })).status, 403);
          }
        }
        assert.equal((await admin.post('/api/admin/trash', { kind: 'customer', id: saved.id }, false)).status, 419);
      });
      await t.test('Loan deletion hides collections and receipts without removing their data', async () => {
        success(await admin.post('/api/admin/trash', { kind: 'loan', id: liveLoan.id }));
        assert(!success(await admin.get('/api/admin/bootstrap')).loans.some(row => row.id === liveLoan.id));
        assert(!success(await employee.get('/api/employee/collections')).some(row => row.loan_id === liveLoan.id));
        assert.equal((await browser.get(`/api/user/receipt?id=${paid.id}`)).status, 404);
        assert.equal((await admin.post('/api/admin/payment', { loan_id: liveLoan.id, installment_id: schedule[1].id, mode: 'Cash' })).status, 404);
        assert.equal((await pool.query('SELECT count(*) n FROM payments WHERE id=$1', [paid.id])).rows[0].n, 1);
        assert.equal((await pool.query('SELECT count(*) n FROM payment_allocations WHERE payment_id=$1', [paid.id])).rows[0].n, 1);
        await assertRlsHidden(true);
        success(await admin.post('/api/admin/restore', { kind: 'loan', id: liveLoan.id }));
        assert.equal(success(await browser.get(`/api/user/receipt?id=${paid.id}`)).amount_paise, paid.amount_paise);
        assert.equal(success(await admin.get(`/api/admin/loan?id=${liveLoan.id}`)).paid_count, 10);
      });
      await t.test('Customer restore brings back linked data while leaving independently deleted loans in Trash', async () => {
        success(await admin.post('/api/admin/trash', { kind: 'loan', id: separateLoan.id }));
        success(await admin.post('/api/admin/trash', { kind: 'customer', id: saved.id }));
        assert.equal((await browser.get('/api/user/bootstrap')).status, 401);
        assert(!success(await admin.get('/api/admin/bootstrap')).customers.some(row => row.id === saved.id));
        assert(!success(await admin.get('/api/admin/accounts')).some(row => row.customer_id === saved.id));
        assert.equal((await admin.post('/api/admin/customer', { id: saved.id, name: 'Attempt', phone: '9000000021' })).status, 404);
        assert.equal((await admin.post('/api/admin/restore', { kind: 'loan', id: separateLoan.id })).status, 404);
        await assertRlsHidden(false);
        const trash = success(await admin.get('/api/admin/trash'));
        const deleted = trash.find(row => row.kind === 'customer' && row.id === saved.id);
        assert.equal(new Date(deleted.restore_until) - new Date(deleted.deleted_at), 30 * 86400000);
        success(await admin.post('/api/admin/restore', { kind: 'customer', id: saved.id }));
        const loans = success(await admin.get('/api/admin/bootstrap')).loans;
        assert(loans.some(row => row.id === liveLoan.id));
        assert(!loans.some(row => row.id === separateLoan.id));
        assert.equal((await browser.get('/api/user/bootstrap')).status, 401);
        assert.equal((await pool.query('SELECT active FROM profiles WHERE id=$1', [profile.id])).rows[0].active, true);
      });
      await t.test('Restore expires after 30 days and concurrent operations are serialized', async () => {
        await pool.query("UPDATE loans SET deleted_at=now()-interval '31 days' WHERE id=$1", [separateLoan.id]);
        assert.equal((await admin.post('/api/admin/restore', { kind: 'loan', id: separateLoan.id })).status, 410);
        assert.equal(success(await admin.get('/api/admin/trash')).find(row => row.kind === 'loan' && row.id === separateLoan.id).can_restore, false);
        const results = await Promise.all([1, 2].map(() => admin.post('/api/admin/trash', { kind: 'loan', id: liveLoan.id })));
        assert.deepEqual(results.map(row => row.status).sort(), [200, 409]);
        const restored = await Promise.all([1, 2].map(() => admin.post('/api/admin/restore', { kind: 'loan', id: liveLoan.id })));
        assert.deepEqual(restored.map(row => row.status).sort(), [200, 409]);
      });
      await t.test('Deleted staff lose access and the owner cannot be deleted', async () => {
        const staff = success(await admin.post('/api/admin/account', { role: 'employee', username: 'trash.employee', display_name: 'Trash employee', password }));
        const session = new BrowserSession(config.origin);
        success(await session.post('/api/auth/login', { space: 'employee', username: 'trash.employee', password }));
        success(await admin.post('/api/admin/trash', { kind: 'employee', id: staff.id }));
        assert.equal((await session.get('/api/employee/bootstrap')).status, 401);
        assert.equal((await session.post('/api/auth/login', { space: 'employee', username: 'trash.employee', password })).status, 401);
        assert(!success(await admin.get('/api/admin/accounts')).some(row => row.id === staff.id));
        assert.equal((await admin.post('/api/admin/account-update', { id: staff.id, active: 1 })).status, 404);
        const owner = (await pool.query("SELECT id FROM profiles WHERE username='owner'")).rows[0];
        assert.equal((await admin.post('/api/admin/trash', { kind: 'employee', id: owner.id })).status, 404);
        success(await admin.post('/api/admin/restore', { kind: 'employee', id: staff.id }));
        assert.equal((await session.get('/api/employee/bootstrap')).status, 401);
        success(await session.post('/api/auth/login', { space: 'employee', username: 'trash.employee', password }));
        success(await admin.post('/api/admin/account-update', { id: staff.id, active: 0 }));
        success(await admin.post('/api/admin/trash', { kind: 'employee', id: staff.id }));
        success(await admin.post('/api/admin/restore', { kind: 'employee', id: staff.id }));
        assert.equal((await pool.query('SELECT active FROM profiles WHERE id=$1', [staff.id])).rows[0].active, false);
        success(await admin.post('/api/admin/trash', { kind: 'employee', id: staff.id }));
        await pool.query("UPDATE profiles SET deleted_at=now()-interval '31 days' WHERE id=$1", [staff.id]);
        assert.equal((await admin.post('/api/admin/restore', { kind: 'employee', id: staff.id })).status, 410);
      });
      await t.test('Financial backup retains trashed customers, loans and original deletion deadlines', async () => {
        success(await admin.post('/api/admin/trash', { kind: 'customer', id: saved.id }));
        const backup = success(await admin.get('/api/admin/backup'));
        assert(backup.customers.find(row => row.id === saved.id).deleted_at);
        const deletedLoan = backup.loans.find(row => row.id === separateLoan.id);
        assert(deletedLoan.deleted_at);
        assert(backup.receipts.some(row => row.id === paid.id));
        await pool.query(`DROP DATABASE "${restoreName}"`);
        await pool.query(`CREATE DATABASE "${restoreName}"`);
        const restoredUrl = new URL(databaseUrl); restoredUrl.pathname = '/' + restoreName;
        const restored = createPool({ ...config, databaseUrl: restoredUrl.toString() });
        try {
          await migrate(restored);
          const owner = (await restored.query("INSERT INTO profiles(username,display_name,role) VALUES('restored.admin','Admin','admin') RETURNING *")).rows[0];
          await importFinancial(restored, owner, { backup });
          const roundtrip = await exportFinancial(restored, owner);
          assert.equal(roundtrip.customers.length, backup.customers.length);
          assert.equal(roundtrip.receipts.length, backup.receipts.length);
          assert.equal(roundtrip.loans.find(row => row.id === separateLoan.id).deleted_at.toISOString(), deletedLoan.deleted_at);
          const active = success(await admin.get('/api/admin/bootstrap'));
          assert(!active.loans.some(row => row.id === liveLoan.id));
        } finally { await restored.end(); }
        const actions = success(await admin.get('/api/admin/activity')).map(row => row.action);
        assert(actions.includes('record.trashed')); assert(actions.includes('record.restored'));
      });
    });
    await t.test('Existing version upgrades without changing customer records, balances or credentials', async () => {
      const name = testName + '_upgrade';
      await controlPool.query(`CREATE DATABASE "${name}"`);
      const url = new URL(databaseUrl); url.pathname = '/' + name;
      const upgrade = createPool({ ...config, databaseUrl: url.toString() });
      try {
        const initial = await readFile(new URL('../supabase/migrations/202611220001_initial.sql', import.meta.url), 'utf8');
        await upgrade.query(initial);
        await upgrade.query('CREATE TABLE saradha_private.migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
        await upgrade.query('INSERT INTO saradha_private.migrations(name,checksum) VALUES($1,$2)', ['202611220001_initial.sql', createHash('sha256').update(initial).digest('hex')]);
        const owner = (await upgrade.query("INSERT INTO profiles(username,display_name,role) VALUES('existing.owner','Existing owner','admin') RETURNING *")).rows[0];
        await upgrade.query('INSERT INTO saradha_private.credentials(user_id,password_hash) VALUES($1,$2)', [owner.id, 'synthetic-unchanged-hash']);
        const customer = (await upgrade.query("INSERT INTO customers(name,phone,created_by) VALUES('Existing customer','+919000000031',$1) RETURNING *", [owner.id])).rows[0];
        const loans = (await upgrade.query(`INSERT INTO loans(customer_id,principal_paise,deduction_paise,disbursed_paise,deduction_bps,tenure_months,due_day,start_date,created_by)
          VALUES($1,5000000,800000,4200000,1600,10,5,'2026-11-22',$2) RETURNING *`, [customer.id, owner.id])).rows;
        await migrate(upgrade); await migrate(upgrade);
        assert.deepEqual((await upgrade.query('SELECT id,phone FROM customers')).rows, [{ id: customer.id, phone: customer.phone }]);
        assert.equal((await upgrade.query('SELECT principal_paise FROM loans WHERE id=$1', [loans[0].id])).rows[0].principal_paise, 5000000);
        assert.equal((await upgrade.query('SELECT password_hash FROM saradha_private.credentials WHERE user_id=$1', [owner.id])).rows[0].password_hash, 'synthetic-unchanged-hash');
        assert.equal((await upgrade.query('SELECT deleted_at FROM customers WHERE id=$1', [customer.id])).rows[0].deleted_at, null);
        assert.equal((await upgrade.query('SELECT count(*) n FROM saradha_private.migrations')).rows[0].n, 8);
      } finally { await upgrade.end(); await controlPool.query(`DROP DATABASE "${name}"`); }
    });
    await t.test('Each new loan can use its own term without changing defaults or existing schedules', async () => {
      const rules = success(await admin.get('/api/admin/bootstrap')).settings;
      const before = success(await admin.get(`/api/admin/loan?id=${loanId}`));
      const custom = success(await admin.post('/api/admin/loan', { customer_id: customerId, amount: '100000', start_date: '2026-11-22', tenure_months: '12' }));
      const saved = success(await admin.get(`/api/admin/loan?id=${custom.id}`));
      assert.equal(saved.tenure_months, 12); assert.equal(saved.schedule.length, 12);
      assert.equal(saved.schedule[0].due_date, '2026-12-05');
      assert.equal(saved.schedule.at(-1).due_date, '2027-11-05');
      assert.equal(saved.schedule[0].amount_paise, 833333);
      assert.equal(saved.schedule.at(-1).amount_paise, 833337);
      assert.equal(saved.schedule.reduce((sum, row) => sum + row.amount_paise, 0), 10000000);
      assert.equal(saved.deduction_bps, rules.deduction_bps);
      assert.equal(saved.deduction_paise, 1600000); assert.equal(saved.disbursed_paise, 8400000);
      assert.deepEqual(success(await admin.get(`/api/admin/loan?id=${loanId}`)).schedule, before.schedule);
      assert.equal(success(await admin.get('/api/admin/bootstrap')).settings.tenure_months, rules.tenure_months);
      const normal = success(await admin.post('/api/admin/loan', { customer_id: customerId, amount: '10000', start_date: '2026-11-22' }));
      assert.equal(success(await admin.get(`/api/admin/loan?id=${normal.id}`)).tenure_months, rules.tenure_months);
      const single = success(await admin.post('/api/admin/loan', { customer_id: customerId, amount: '10000', start_date: '2026-11-22', tenure_months: 1 }));
      assert.equal(success(await admin.get(`/api/admin/loan?id=${single.id}`)).schedule.length, 1);
      const maximum = success(await admin.post('/api/admin/loan', { customer_id: customerId, amount: '10000', start_date: '2026-11-22', tenure_months: 60 }));
      assert.equal(success(await admin.get(`/api/admin/loan?id=${maximum.id}`)).schedule.length, 60);
      for (const term of [0, 61, 1.5, '', null, 'twelve']) {
        assert.equal((await admin.post('/api/admin/loan', { customer_id: customerId, amount: '10000', start_date: '2026-11-22', tenure_months: term })).status, 422);
      }
      assert.equal((await employee.post('/api/employee/loan', { customer_id: customerId, amount: '10000', start_date: '2026-11-22', tenure_months: 12 })).status, 403);
      const sandbox = { window: {} };
      runInNewContext(await readFile(new URL('../public/assets/api.js', import.meta.url), 'utf8'), sandbox);
      const preview = sandbox.window.SaradhaAPI.previewLoan('100000', '2026-11-22', rules, '12');
      assert.deepEqual(JSON.parse(JSON.stringify(preview.schedule)), saved.schedule.map(({ installment_no, due_date, amount_paise }) => ({ installment_no, due_date, amount_paise })));
      for (const term of [0, 61, 1.5, '', null]) assert.throws(() => sandbox.window.SaradhaAPI.previewLoan('100000', '2026-11-22', rules, term));
      const backup = success(await admin.get('/api/admin/backup'));
      assert.equal(backup.loans.find(row => row.id === custom.id).tenure_months, 12);
    });
    await t.test('Expired customer retirement releases phones without giving new customers old data', async t => {
      const owner = (await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
      const auth = new AuthService(pool, config);
      const saved = success(await admin.post('/api/admin/customer', { name: 'Private retiring name', phone: '9000000041', address: 'Private retiring address', identity_reference: 'PRIVATE-REFERENCE' }));
      const loan = success(await admin.post('/api/admin/loan', { customer_id: saved.id, amount: '10000', start_date: '2026-11-22' }));
      const schedule = success(await admin.get(`/api/admin/loan?id=${loan.id}`)).schedule;
      const payment = success(await admin.post('/api/admin/payment', { loan_id: loan.id, installment_id: schedule[0].id, mode: 'Cash' }));
      success(await admin.post('/api/admin/foreclosure',{loan_id:loan.id,mode:'Cash'}));
      const profile = (await pool.query('SELECT * FROM profiles WHERE customer_id=$1', [saved.id])).rows[0];
      const oldBrowser = new BrowserSession(config.origin);
      const challenge = success(await oldBrowser.post('/api/auth/otp/request', { mobile: '9000000041' }));
      success(await oldBrowser.post('/api/auth/otp/verify', { code: challenge.code }));
      success(await admin.post('/api/admin/trash', { kind: 'customer', id: saved.id }));
      await t.test('Before 30 days the phone stays reserved and contact details remain restorable', async () => {
        await pool.query("UPDATE customers SET deleted_at=now()-interval '29 days' WHERE id=$1", [saved.id]);
        const result = await auth.retireExpiredCustomers({ phone: '+919000000041' });
        assert.equal(result.retired, 0);
        assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1', [saved.id])).rows[0].phone, '+919000000041');
        assert.equal((await admin.post('/api/admin/customer', { name: 'Too soon', phone: '9000000041' })).status, 409);
        success(await admin.post('/api/admin/restore', { kind: 'customer', id: saved.id }));
        assert.equal((await pool.query('SELECT address FROM customers WHERE id=$1', [saved.id])).rows[0].address, 'Private retiring address');
        success(await admin.post('/api/admin/trash', { kind: 'customer', id: saved.id }));
      });
      await t.test('Phone reuse triggers retirement, removes contact data and creates a separate identity', async () => {
        await pool.query("UPDATE customers SET deleted_at=now()-interval '31 days' WHERE id=$1", [saved.id]);
        const replacement = success(await admin.post('/api/admin/customer', { name: 'New number owner', phone: '9000000041' }));
        assert.notEqual(replacement.id, saved.id);
        const old = (await pool.query('SELECT * FROM customers WHERE id=$1', [saved.id])).rows[0];
        assert.equal(old.phone, ''); assert.equal(old.address, ''); assert.equal(old.identity_reference, '');
        assert.equal(old.name, `Deleted customer #${saved.id}`); assert(old.phone_released_at);
        const retired = (await pool.query('SELECT * FROM profiles WHERE id=$1', [profile.id])).rows[0];
        assert.equal(retired.active, false); assert(retired.deleted_at);
        assert.notEqual(retired.auth_user_id, profile.auth_user_id);
        assert.equal(retired.display_name, old.name); assert.equal(retired.login_email, null);
        assert.equal((await admin.post('/api/admin/restore', { kind: 'customer', id: saved.id })).status, 410);
        assert.equal((await oldBrowser.get('/api/user/bootstrap')).status, 401);
        // Clear only the synthetic rate-limit fixture to obtain a new challenge immediately.
        await pool.query('DELETE FROM saradha_private.auth_attempts');
        const newBrowser = new BrowserSession(config.origin);
        const otp = success(await newBrowser.post('/api/auth/otp/request', { mobile: '9000000041' }));
        success(await newBrowser.post('/api/auth/otp/verify', { code: otp.code }));
        const state = success(await newBrowser.get('/api/user/bootstrap'));
        assert.equal(state.user.customer_id, replacement.id);
        assert.deepEqual(state.loans, []); assert.deepEqual(state.payments, []);
        assert.equal((await newBrowser.get(`/api/user/loan?id=${loan.id}`)).status, 404);
        assert.equal((await newBrowser.get(`/api/user/receipt?id=${payment.id}`)).status, 404);
        assert.equal((await pool.query('SELECT principal_paise FROM loans WHERE id=$1', [loan.id])).rows[0].principal_paise, 1000000);
        assert.equal((await pool.query('SELECT amount_paise FROM payments WHERE id=$1', [payment.id])).rows[0].amount_paise, payment.amount_paise);
        assert.equal((await pool.query('SELECT count(*) n FROM payment_allocations WHERE payment_id=$1', [payment.id])).rows[0].n, 1);
        const concurrent = await Promise.all([auth.retireExpiredCustomers({ phone: '+919000000041' }), auth.retireExpiredCustomers({ phone: '+919000000041' })]);
        assert.equal(concurrent.reduce((sum, value) => sum + value.retired, 0), 0);
        assert.equal((await pool.query("SELECT count(*) n FROM audit_log WHERE action='customer.retired' AND detail LIKE $1", [`CUST-${saved.id} /%`])).rows[0].n, 1);
      });
      await t.test('Provider failures keep numbers reserved and a retry handles an already-removed identity', async () => {
        const pending = success(await admin.post('/api/admin/customer', { name: 'Provider retry', phone: '9000000042' }));
        const original = (await pool.query('SELECT * FROM profiles WHERE customer_id=$1', [pending.id])).rows[0];
        success(await admin.post('/api/admin/trash', { kind: 'customer', id: pending.id }));
        await pool.query("UPDATE customers SET deleted_at=now()-interval '31 days' WHERE id=$1", [pending.id]);
        const remote = new AuthService(pool, { ...config, authMode: 'supabase' });
        let calls = 0;
        remote.provider = () => ({ auth: { admin: { deleteUser: async id => { assert.equal(id, original.auth_user_id); calls++; return { error: { status: 503 } }; } } } });
        const failed = await remote.retireExpiredCustomers({ phone: '+919000000042' });
        assert.equal(failed.pending, 1); assert.equal(failed.retired, 0);
        let customer = (await pool.query('SELECT * FROM customers WHERE id=$1', [pending.id])).rows[0];
        assert.equal(customer.phone_released_at, null); assert(customer.cleanup_failed_at); assert.equal(customer.phone, '+919000000042');
        assert.equal(success(await admin.get('/api/admin/trash')).find(row => row.kind === 'customer' && row.id === pending.id).cleanup_status, 'pending');
        await remote.retireExpiredCustomers({ phone: '+919000000042' }); assert.equal(calls, 1);
        assert.equal((await admin.post('/api/admin/customer', { name: 'Blocked while pending', phone: '9000000042' })).status, 409);
        remote.provider = () => ({ auth: { admin: { deleteUser: async () => ({ error: { status: 404, code: 'user_not_found' } }) } } });
        const retry = await remote.retireExpiredCustomers({ phone: '+919000000042', force: true });
        assert.equal(retry.retired, 1);
        customer = (await pool.query('SELECT * FROM customers WHERE id=$1', [pending.id])).rows[0];
        assert.equal(customer.phone, ''); assert(customer.phone_released_at); assert.equal(customer.cleanup_failed_at, null);
      });
      await t.test('Concurrent retirement performs one provider deletion and one audit event', async () => {
        const saved = success(await admin.post('/api/admin/customer', { name: 'Concurrent retire', phone: '9000000043' }));
        success(await admin.post('/api/admin/trash', { kind: 'customer', id: saved.id }));
        await pool.query("UPDATE customers SET deleted_at=now()-interval '31 days' WHERE id=$1", [saved.id]);
        const remote = new AuthService(pool, { ...config, authMode: 'supabase' });
        let calls = 0;
        remote.provider = () => ({ auth: { admin: { deleteUser: async () => { calls++; return { error: null }; } } } });
        const results = await Promise.all([remote.retireExpiredCustomers({ phone: '+919000000043' }), remote.retireExpiredCustomers({ phone: '+919000000043' })]);
        assert.equal(calls, 1); assert.equal(results.reduce((sum, row) => sum + row.retired, 0), 1);
      });
      await t.test('Importing old expired financial backups cannot reintroduce retired contact details', async () => {
        const saved = success(await admin.post('/api/admin/customer', { name: 'Expired backup name', phone: '9000000044', address: 'Expired backup address' }));
        success(await admin.post('/api/admin/trash', { kind: 'customer', id: saved.id }));
        await pool.query("UPDATE customers SET deleted_at=now()-interval '31 days' WHERE id=$1", [saved.id]);
        const backup = success(await admin.get('/api/admin/backup'));
        assert.equal(backup.customers.find(row => row.id === saved.id).phone, '+919000000044');
        await pool.query(`DROP DATABASE "${restoreName}"`); await pool.query(`CREATE DATABASE "${restoreName}"`);
        const url = new URL(databaseUrl); url.pathname = '/' + restoreName;
        const restored = createPool({ ...config, databaseUrl: url.toString() });
        try {
          await migrate(restored);
          const owner = (await restored.query("INSERT INTO profiles(username,display_name,role) VALUES('retention.restore','Admin','admin') RETURNING *")).rows[0];
          await importFinancial(restored, owner, { backup });
          for (const id of [saved.id, profile.customer_id]) {
            const row = (await restored.query('SELECT * FROM customers WHERE id=$1', [id])).rows[0];
            assert.equal(row.phone, ''); assert.equal(row.address, ''); assert.equal(row.identity_reference, ''); assert(row.phone_released_at);
          }
          const exported = await exportFinancial(restored, owner);
          const encoded = JSON.stringify(exported);
          assert(!encoded.includes('Expired backup name')); assert(!encoded.includes('9000000044'));
          assert.equal(exported.loans.length, backup.loans.length); assert.equal(exported.receipts.length, backup.receipts.length);
        } finally { await restored.end(); }
        assert.equal((await employee.post('/api/employee/retention', {})).status, 403);
        assert.equal((await admin.post('/api/admin/retention', {}, false)).status, 419);
        const result = success(await admin.post('/api/admin/retention', {})); assert(result.retired >= 1);
      });
    });
    await t.test('Server startup automatically retires expired customer records before serving requests', async () => {
      const saved = success(await admin.post('/api/admin/customer', { name: 'Startup retirement', phone: '9000000045' }));
      success(await admin.post('/api/admin/trash', { kind: 'customer', id: saved.id }));
      await pool.query("UPDATE customers SET deleted_at=now()-interval '31 days' WHERE id=$1", [saved.id]);
      const child = spawn(process.execPath, ['server/index.js'], {
        cwd: new URL('../', import.meta.url),
        env: { ...process.env, DATABASE_URL: config.databaseUrl, AUTH_MODE: 'local', NODE_ENV: 'test', PORT: '0', HOST: '127.0.0.1',
          APP_ORIGIN: 'http://127.0.0.1:8080', TOKEN_ENCRYPTION_KEY: config.encryptionKey.toString('hex'), SETUP_KEY: config.setupKey },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Startup timed out')), 15000);
          child.stdout.on('data', chunk => { if (String(chunk).includes('Saradha Finance is ready')) { clearTimeout(timer); resolve(); } });
          child.once('error', error => { clearTimeout(timer); reject(error); });
          child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited during startup: ${code}`)); });
        });
        const record = (await pool.query('SELECT phone,phone_released_at FROM customers WHERE id=$1', [saved.id])).rows[0];
        assert.equal(record.phone, ''); assert(record.phone_released_at);
      } finally {
        const closed = new Promise(resolve => child.once('close', resolve));
        child.kill('SIGTERM'); await closed;
      }
    });
    await t.test('Financial controls block unpaid deletion and preserve balanced repayment totals', async () => {
      const saved=success(await admin.post('/api/admin/customer',{name:'Financial guards',phone:'9000000061',assigned_employee_id:employeeId}));
      const created=success(await admin.post('/api/admin/loan',{customer_id:saved.id,amount:'10000',start_date:'2026-11-22',tenure_months:3}));
      let loan=success(await admin.get(`/api/admin/loan?id=${created.id}`));
      const paid=success(await admin.post('/api/admin/payment',{loan_id:created.id,installment_id:loan.schedule[0].id,mode:'Cash'}));
      assert.equal((await admin.post('/api/admin/trash',{kind:'loan',id:created.id})).status,409);
      assert.equal((await admin.post('/api/admin/trash',{kind:'customer',id:saved.id})).status,409);
      assert.equal((await employee.post('/api/employee/installment',{id:loan.schedule[1].id,amount:'4000',due_date:'2027-01-05',reason:'Adjustment'})).status,403);
      assert.equal((await admin.post('/api/admin/installment',{id:loan.schedule[1].id,amount:'4000',due_date:'2027-01-05'})).status,422);
      success(await admin.post('/api/admin/installment',{id:loan.schedule[1].id,amount:'4000',due_date:'2027-01-05',reason:'Customer payment timing approved'}));
      loan=success(await admin.get(`/api/admin/loan?id=${created.id}`));
      assert.deepEqual(loan.schedule.map(row=>row.amount_paise),[333333,400000,266667]);
      assert.equal(loan.schedule.reduce((sum,row)=>sum+row.amount_paise,0),loan.principal_paise);
      assert.equal(success(await admin.get(`/api/admin/receipt?id=${paid.id}`)).amount_paise,333333);
      assert.equal((await admin.post('/api/admin/installment',{id:loan.schedule[0].id,amount:'3000',due_date:'2026-12-05',reason:'Cannot change paid'})).status,409);
      assert.equal((await admin.post('/api/admin/installment',{id:loan.schedule[1].id,amount:'99999',due_date:'2027-01-05',reason:'Invalid total'})).status,409);
      await pool.query('UPDATE installments SET amount_paise=amount_paise+100 WHERE id=$1',[loan.schedule[1].id]);
      assert(success(await admin.get('/api/admin/financial-checks')).some(row=>row.id===created.id));
      assert.equal((await admin.post('/api/admin/payment',{loan_id:created.id,installment_id:loan.schedule[1].id,mode:'Cash'})).status,409);
      success(await admin.post('/api/admin/installment',{id:loan.schedule[1].id,amount:'4000',due_date:'2027-01-05',reason:'Repair old schedule discrepancy'}));
      assert(!success(await admin.get('/api/admin/financial-checks')).some(row=>row.id===created.id));
      success(await admin.post('/api/admin/payment',{loan_id:created.id,installment_id:loan.schedule[1].id,mode:'Cash'}));
      assert.equal((await admin.post('/api/admin/installment',{id:loan.schedule[2].id,amount:'2600',due_date:'2027-02-05',reason:'Last EMI total cannot change'})).status,409);
      success(await admin.post('/api/admin/installment',{id:loan.schedule[2].id,amount:'2666.67',due_date:'2027-02-06'}));
      const closed=success(await admin.post('/api/admin/foreclosure',{loan_id:created.id,mode:'Cash'}));
      success(await admin.post('/api/admin/trash',{kind:'loan',id:created.id}));
      success(await admin.post('/api/admin/restore',{kind:'loan',id:created.id}));
      success(await admin.post('/api/admin/void',{id:closed.id,reason:'Synthetic settlement reversed'}));
      assert.equal((await admin.post('/api/admin/trash',{kind:'loan',id:created.id})).status,409);
      const legacy=success(await admin.post('/api/admin/customer',{name:'Legacy hidden debt',phone:'9000000062'}));
      const debt=success(await admin.post('/api/admin/loan',{customer_id:legacy.id,amount:'10000',start_date:'2026-11-22'}));
      await pool.query("UPDATE customers SET deleted_at=now()-interval '31 days',deleted_by=created_by WHERE id=$1",[legacy.id]);
      const retention=new AuthService(pool,config);
      assert.equal((await retention.retireExpiredCustomers({phone:'+919000000062'})).retired,0);
      assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1',[legacy.id])).rows[0].phone,'+919000000062');
      const exception=success(await admin.get('/api/admin/financial-checks')).find(row=>row.id===debt.id);
      assert.equal(exception.outstanding_paise,1000000);assert(exception.customer_deleted_at);
      assert.equal(success(await admin.get('/api/admin/trash')).find(row=>row.kind==='customer'&&row.id===legacy.id).cleanup_status,'balance_blocked');
      assert.equal((await employee.get('/api/employee/financial-checks')).status,403);
    });
    await t.test('Existing mobile changes require an Admin-approved, session-bound OTP proof',async()=>{
      await pool.query('DELETE FROM saradha_private.auth_attempts');
      const saved=success(await admin.post('/api/admin/customer',{name:'Verified change',phone:'9000000063',assigned_employee_id:employeeId}));
      const loan=success(await admin.post('/api/admin/loan',{customer_id:saved.id,amount:'10000',start_date:'2026-11-22'}));
      const oldProfile=(await pool.query('SELECT * FROM profiles WHERE customer_id=$1',[saved.id])).rows[0];
      const oldBrowser=new BrowserSession(config.origin);
      const login=success(await oldBrowser.post('/api/auth/otp/request',{mobile:'9000000063'}));
      success(await oldBrowser.post('/api/auth/otp/verify',{code:login.code}));
      assert.equal((await employee.post('/api/employee/customer',{id:saved.id,name:'Verified change',phone:'9000000064'})).status,403);
      assert.equal((await admin.post('/api/admin/customer',{id:saved.id,name:'Verified change',phone:'9000000064'})).status,409);
      assert.equal((await employee.post('/api/employee/mobile-change-request',{id:saved.id,phone:'9000000064',reason:'Identity checked',identity_confirmed:'1'})).status,403);
      assert.equal((await admin.post('/api/admin/mobile-change-request',{id:saved.id,phone:'9000000064',reason:'Identity checked'})).status,422);
      const proof=success(await admin.post('/api/admin/mobile-change-request',{id:saved.id,phone:'9000000064',reason:'Identity documents checked in person',identity_confirmed:'1'}));
      assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1',[saved.id])).rows[0].phone,'+919000000063');
      assert.equal((await oldBrowser.get('/api/user/bootstrap')).status,200);
      const otherAdmin=new BrowserSession(config.origin);
      success(await otherAdmin.post('/api/auth/login',{space:'admin',username:'owner',password}));
      assert.equal((await otherAdmin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:proof.code})).status,403);
      const wrong=proof.code==='000000'?'111111':'000000';
      assert.equal((await admin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:wrong})).status,401);
      success(await admin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:proof.code}));
      assert.equal((await oldBrowser.get('/api/user/bootstrap')).status,401);
      assert.equal((await admin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:proof.code})).status,403);
      const next=(await pool.query('SELECT * FROM profiles WHERE customer_id=$1',[saved.id])).rows[0];
      assert.equal(next.id,oldProfile.id);assert.notEqual(next.auth_user_id,oldProfile.auth_user_id);
      const customer=new BrowserSession(config.origin);
      const otp=success(await customer.post('/api/auth/otp/request',{mobile:'9000000064'}));
      success(await customer.post('/api/auth/otp/verify',{code:otp.code}));
      assert.equal(success(await customer.get('/api/user/bootstrap')).user.customer_id,saved.id);
      assert.equal(success(await customer.get(`/api/user/loan?id=${loan.id}`)).customer_id,saved.id);
      assert.equal((await customer.post('/api/user/mobile-change-request',{id:saved.id,phone:'9000000065',reason:'Not allowed',identity_confirmed:'1'})).status,403);
    });
    await t.test('Wrong or expired mobile proofs never replace the existing customer mobile',async()=>{
      await pool.query('DELETE FROM saradha_private.auth_attempts');
      const saved=success(await admin.post('/api/admin/customer',{name:'Proof limits',phone:'9000000065'}));
      let proof=success(await admin.post('/api/admin/mobile-change-request',{id:saved.id,phone:'9000000066',reason:'Identity reviewed',identity_confirmed:'1'}));
      const wrong=proof.code==='000000'?'111111':'000000';
      for(let i=0;i<5;i++) assert.equal((await admin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:wrong})).status,401);
      assert.equal((await admin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:proof.code})).status,409);
      proof=success(await admin.post('/api/admin/mobile-change-request',{id:saved.id,phone:'9000000067',reason:'Identity reviewed again',identity_confirmed:'1'}));
      await pool.query("UPDATE saradha_private.mobile_changes SET expires_at=now()-interval '1 second' WHERE customer_id=$1",[saved.id]);
      assert.equal((await admin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:proof.code})).status,409);
      assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1',[saved.id])).rows[0].phone,'+919000000065');
      await cleanupMobileChanges(new AuthService(pool,config));
      assert.equal((await pool.query('SELECT count(*) n FROM saradha_private.mobile_changes WHERE customer_id=$1',[saved.id])).rows[0].n,0);
    });
    await t.test('Hosted mobile verification swaps identity only after provider proof and safely retries old identity cleanup',async()=>{
      await pool.query('DELETE FROM saradha_private.auth_attempts');
      const saved=success(await admin.post('/api/admin/customer',{name:'Hosted proof simulation',phone:'9000000068'}));
      const old=(await pool.query('SELECT * FROM profiles WHERE customer_id=$1',[saved.id])).rows[0];
      const owner=(await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
      const sessionHash=createHash('sha256').update(admin.cookies.get('sf_session_admin')).digest('hex');
      const auth=new AuthService(pool,{...config,authMode:'supabase'});
      const id='00000000-0000-4000-8000-000000000069';
      let valid=false,failDelete=true;
      const deleted=[];
      auth.provider=()=>({auth:{admin:{
        createUser:async input=>{assert.equal(input.phone_confirm,false);return {data:{user:{id}},error:null};},
        deleteUser:async value=>{deleted.push(value);return {error:failDelete?{status:503}:null};}
      },signInWithOtp:async input=>{assert.equal(input.options.shouldCreateUser,false);return {error:null};},
      verifyOtp:async()=>({error:null,data:{user:{id:valid?id:'00000000-0000-4000-8000-000000000099',phone:'+919000000069'},session:{access_token:'synthetic-test-token'}}})}});
      const proof=await startMobileChange(auth,owner,sessionHash,{id:saved.id,phone:'9000000069',reason:'Verified identity in person',identity_confirmed:true});
      assert.equal(proof.code,undefined);
      await assert.rejects(verifyMobileChange(auth,owner,sessionHash,{request_id:proof.request_id,code:'123456'}));
      assert.equal((await pool.query('SELECT auth_user_id FROM profiles WHERE id=$1',[old.id])).rows[0].auth_user_id,old.auth_user_id);
      valid=true;
      const result=await verifyMobileChange(auth,owner,sessionHash,{request_id:proof.request_id,code:'123456'});
      assert.equal(result.cleanup_pending,1);
      assert.equal((await pool.query('SELECT auth_user_id FROM profiles WHERE id=$1',[old.id])).rows[0].auth_user_id,id);
      assert(deleted.includes(old.auth_user_id));assert(!deleted.includes(id));
      failDelete=false;await cleanupMobileChanges(auth,true);
      assert.equal((await pool.query('SELECT count(*) n FROM saradha_private.auth_cleanup WHERE auth_user_id=$1',[old.auth_user_id])).rows[0].n,0);
      await pool.query('INSERT INTO saradha_private.auth_cleanup(auth_user_id) VALUES($1)',[id]);
      await cleanupMobileChanges(auth,true);assert(!deleted.includes(id));
      assert.equal((await employee.get('/api/employee/auth-cleanup')).status,403);
    });
    await t.test('Even fully-paid legacy records with mismatched schedules cannot be deleted or anonymized',async()=>{
      const customer=success(await admin.post('/api/admin/customer',{name:'Paid mismatch review',phone:'9000000071'}));
      const loan=success(await admin.post('/api/admin/loan',{customer_id:customer.id,amount:'10000',start_date:'2026-11-22',tenure_months:1}));
      success(await admin.post('/api/admin/foreclosure',{loan_id:loan.id,mode:'Cash'}));
      await pool.query('UPDATE installments SET amount_paise=amount_paise-100 WHERE loan_id=$1',[loan.id]);
      assert.equal((await admin.post('/api/admin/trash',{kind:'loan',id:loan.id})).status,409);
      assert.equal((await admin.post('/api/admin/trash',{kind:'customer',id:customer.id})).status,409);
      await pool.query("UPDATE customers SET deleted_at=now()-interval '31 days',deleted_by=created_by WHERE id=$1",[customer.id]);
      const auth=new AuthService(pool,config);
      assert.equal((await auth.retireExpiredCustomers({phone:'+919000000071'})).retired,0);
      assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1',[customer.id])).rows[0].phone,'+919000000071');
      assert(success(await admin.get('/api/admin/financial-checks')).some(row=>row.id===loan.id));
    });
    await t.test('Admin recovery revokes sessions and requires a different password before any employee data access',async()=>{
      const original='Recovery-original-2026!',temporary='Recovery-temporary-2026!',next='Recovery-personal-2026!';
      const person=success(await admin.post('/api/admin/account',{role:'employee',username:'recovery.employee',display_name:'Recovery employee',password:original}));
      const browser=new BrowserSession(config.origin);
      success(await browser.post('/api/auth/login',{space:'employee',username:'recovery.employee',password:original}));
      const body={id:person.id,identity_confirmed:'1',reason:'Identity checked in person',temporary_password:temporary,confirm_password:temporary};
      assert.equal((await employee.post('/api/employee/employee-password-reset',body)).status,403);
      success(await admin.post('/api/admin/customer',{name:'Recovery customer',phone:'9000000089'}));
      const visitor=new BrowserSession(config.origin);
      const otp=success(await visitor.post('/api/auth/otp/request',{mobile:'9000000089'}));
      success(await visitor.post('/api/auth/otp/verify',{code:otp.code}));
      assert.equal((await visitor.post('/api/user/employee-password-reset',body)).status,403);
      assert.equal((await admin.post('/api/admin/employee-password-reset',{...body,identity_confirmed:false})).status,422);
      const owner=(await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
      assert.equal((await admin.post('/api/admin/employee-password-reset',{...body,id:owner.id})).status,409);
      success(await admin.post('/api/admin/employee-password-reset',body));
      assert.equal((await browser.get('/api/employee/bootstrap')).status,401);
      assert.equal((await browser.post('/api/auth/login',{space:'employee',username:'recovery.employee',password:original})).status,401);
      const login=success(await browser.post('/api/auth/login',{space:'employee',username:'recovery.employee',password:temporary}));assert(login.user.must_change_password);
      assert.equal((await browser.get('/api/employee/bootstrap')).status,423);
      assert.equal((await browser.get('/api/employee/collections')).status,423);
      assert.equal((await browser.post('/api/employee/customer',{name:'Forbidden',phone:'9000000088'})).status,423);
      const db=await pool.connect();try {
        const profile=(await pool.query('SELECT * FROM profiles WHERE id=$1',[person.id])).rows[0];
        await db.query('BEGIN');await db.query('SET LOCAL ROLE authenticated');await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[profile.auth_user_id]);
        assert.equal((await db.query('SELECT * FROM saradha_private.current_profile()')).rowCount,0);
      }finally{await db.query('ROLLBACK');db.release();}
      assert.equal((await browser.post('/api/employee/password',{current_password:temporary,new_password:temporary,confirm_password:temporary})).status,422);
      assert.equal((await browser.post('/api/employee/password',{current_password:'wrong',new_password:next,confirm_password:next})).status,422);
      success(await browser.post('/api/employee/password',{current_password:temporary,new_password:next,confirm_password:next}));
      assert.equal((await browser.get('/api/employee/bootstrap')).status,401);
      assert.equal((await browser.post('/api/auth/login',{space:'employee',username:'recovery.employee',password:temporary})).status,401);
      const final=success(await browser.post('/api/auth/login',{space:'employee',username:'recovery.employee',password:next}));assert(!final.user.must_change_password);
      success(await browser.get('/api/employee/bootstrap'));
      const audits=(await pool.query("SELECT detail FROM audit_log WHERE action LIKE 'employee.password_reset%' AND detail LIKE $1",[`STAFF-${person.id}%`])).rows;
      assert(audits.length===2);assert(!JSON.stringify(audits).includes(temporary));
    });
    await t.test('Expired temporary passwords and disabled or deleted employees cannot gain access through recovery',async()=>{
      const person=success(await admin.post('/api/admin/account',{role:'employee',username:'recovery.expiry',display_name:'Expiry employee',password:'Original-expiry-2026!'}));
      const body={id:person.id,identity_confirmed:true,reason:'Verified test employee',temporary_password:'Temporary-expiry-2026!',confirm_password:'Temporary-expiry-2026!'};
      success(await admin.post('/api/admin/employee-password-reset',body));
      const browser=new BrowserSession(config.origin);
      success(await browser.post('/api/auth/login',{space:'employee',username:'recovery.expiry',password:body.temporary_password}));
      await pool.query("UPDATE profiles SET temporary_password_expires_at=now()-interval '1 minute' WHERE id=$1",[person.id]);
      assert.equal((await browser.get('/api/auth/session?space=employee')).status,401);
      assert.equal((await browser.post('/api/employee/password',{current_password:body.temporary_password,new_password:'Personal-expiry-2026!',confirm_password:'Personal-expiry-2026!'})).status,401);
      assert.equal((await browser.post('/api/auth/login',{space:'employee',username:'recovery.expiry',password:body.temporary_password})).status,401);
      await pool.query('UPDATE profiles SET active=false WHERE id=$1',[person.id]);
      assert.equal((await admin.post('/api/admin/employee-password-reset',body)).status,409);
      await pool.query("UPDATE profiles SET active=true,deleted_at=now() WHERE id=$1",[person.id]);
      assert.equal((await admin.post('/api/admin/employee-password-reset',body)).status,409);
    });
    await t.test('Uncertain hosted password reset leaves the employee restricted until Admin retries',async()=>{
      const person=success(await admin.post('/api/admin/account',{role:'employee',username:'recovery.hosted',display_name:'Hosted fixture',password:'Original-hosted-2026!'}));
      const owner=(await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
      const auth=new AuthService(pool,{...config,authMode:'supabase'});
      let fail=true,calls=0;
      auth.provider=()=>({auth:{admin:{updateUserById:async(id,values)=>{calls++;assert.equal(values.password,'Temporary-hosted-2026!');return {error:fail?{status:503}:null};}}}});
      const body={id:person.id,identity_confirmed:true,reason:'Verified hosted fixture',temporary_password:'Temporary-hosted-2026!',confirm_password:'Temporary-hosted-2026!'};
      await assert.rejects(()=>auth.resetEmployeePassword(owner,body),/could not be confirmed/);
      let row=(await pool.query('SELECT * FROM profiles WHERE id=$1',[person.id])).rows[0];assert(row.must_change_password);assert(new Date(row.temporary_password_expires_at)<=new Date());
      fail=false;await auth.resetEmployeePassword(owner,body);row=(await pool.query('SELECT * FROM profiles WHERE id=$1',[person.id])).rows[0];
      assert.equal(calls,2);assert(row.must_change_password);assert(new Date(row.temporary_password_expires_at)>new Date());
    });
    await t.test('Direct SMS trial configuration fails closed and never exposes credentials through public config',async()=>{
      const fixture={...process.env,DATABASE_URL:config.databaseUrl,NODE_ENV:'test',AUTH_MODE:'local',APP_ORIGIN:'http://localhost:8080',TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('hex'),SMS_PROVIDER:'twilio',TWILIO_ACCOUNT_SID:'AC'+'1'.repeat(32),TWILIO_VERIFY_SERVICE_SID:'VA'+'2'.repeat(32),TWILIO_AUTH_TOKEN:'3'.repeat(32),TWILIO_ALLOWED_PHONES:'+919000000091'};
      assert.equal(loadConfig(fixture).twilioDailyLimit,10);
      for(const changes of [{TWILIO_AUTH_TOKEN:''},{TWILIO_ALLOWED_PHONES:''},{TWILIO_ALLOWED_PHONES:'+911234'},{TWILIO_DAILY_LIMIT:'0'},{TWILIO_DAILY_LIMIT:'51'},{APP_ORIGIN:'https://example.com'},{AUTH_MODE:'supabase',SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'fake',SUPABASE_SERVICE_ROLE_KEY:'fake'}]) assert.throws(()=>loadConfig({...fixture,...changes}));
    });
    await t.test('Twilio adapter binds approval to the exact verification, recipient, account and service and caps sends atomically',async()=>{
      const cfg={...config,smsProvider:'twilio',twilioAllowedPhones:['+919000000091'],twilioDailyLimit:2,twilioAccountSid:'AC'+'1'.repeat(32),twilioServiceSid:'VA'+'2'.repeat(32),twilioAuthToken:'3'.repeat(32)};
      await pool.query('DELETE FROM saradha_private.sms_daily_usage');
      const sid='VE'+'4'.repeat(32);let calls=0,mode='ok';
      const transport=async(url,options)=>{
        calls++;assert(url.startsWith('https://verify.twilio.com/v2/Services/'+cfg.twilioServiceSid+'/'));
        assert.equal(options.headers.Authorization,'Basic '+Buffer.from(cfg.twilioAccountSid+':'+cfg.twilioAuthToken).toString('base64'));assert.equal(options.redirect,'error');assert(options.signal);
        const values=new URLSearchParams(options.body);
        if(url.endsWith('/VerificationCheck')){assert.equal(values.get('VerificationSid'),sid);assert.equal(values.get('Code'),'654321');assert(!values.has('To'));}
        else{assert.equal(values.get('To'),cfg.twilioAllowedPhones[0]);assert.equal(values.get('Channel'),'sms');}
        if(mode==='network')throw Error('Synthetic network error containing '+cfg.twilioAuthToken);
        if(mode==='provider')return new Response(JSON.stringify({code:20003,message:cfg.twilioAuthToken}),{status:401});
        const data={sid,account_sid:cfg.twilioAccountSid,service_sid:cfg.twilioServiceSid,to:cfg.twilioAllowedPhones[0],channel:'sms',status:url.endsWith('/VerificationCheck')?'approved':'pending'};
        if(mode==='mismatch')data.to='+919000000092';
        return new Response(JSON.stringify(data));
      };
      const adapter=new TwilioVerify(pool,cfg,transport);
      await assert.rejects(()=>adapter.send('+919000000092'),e=>e.status===403);assert.equal(calls,0);
      const sent=await adapter.send(cfg.twilioAllowedPhones[0]);assert.equal(sent.sid,sid);
      assert(await adapter.check(sid,sent.service,cfg.twilioAllowedPhones[0],'654321'));
      mode='mismatch';assert.equal(await adapter.check(sid,sent.service,cfg.twilioAllowedPhones[0],'654321'),false);
      await assert.rejects(()=>adapter.check(sid,'VA'+'9'.repeat(32),cfg.twilioAllowedPhones[0],'654321'),e=>e.status===401);
      mode='network';await assert.rejects(()=>adapter.send(cfg.twilioAllowedPhones[0]),e=>e.status===503&&!e.message.includes(cfg.twilioAuthToken));
      mode='provider';await assert.rejects(()=>adapter.check(sid,sent.service,cfg.twilioAllowedPhones[0],'654321'),e=>e.status===503&&!e.message.includes(cfg.twilioAuthToken));
      mode='ok';const before=calls;await assert.rejects(()=>adapter.send(cfg.twilioAllowedPhones[0]),e=>e.status===429);assert.equal(calls,before);
      await pool.query('DELETE FROM saradha_private.sms_daily_usage');
      const attempts=await Promise.allSettled(Array.from({length:5},()=>adapter.send(cfg.twilioAllowedPhones[0])));
      assert.equal(attempts.filter(x=>x.status==='fulfilled').length,2);
      assert.equal((await pool.query('SELECT attempts FROM saradha_private.sms_daily_usage')).rows[0].attempts,2);
      const db=await pool.connect();try{await db.query('BEGIN');await db.query('SET LOCAL ROLE authenticated');await assert.rejects(()=>db.query('SELECT * FROM saradha_private.sms_daily_usage'));}finally{await db.query('ROLLBACK');db.release();}
    });
    await t.test('SMS customer sign-in and Admin mobile approval use provider proof without sample-code fallback',async()=>{
      const cfg={...config,smsProvider:'twilio',twilioAllowedPhones:['+919000000091','+919000000092','+919000000093'],twilioDailyLimit:20,twilioAccountSid:'AC'+'1'.repeat(32),twilioServiceSid:'VA'+'2'.repeat(32),twilioAuthToken:'3'.repeat(32)};
      await pool.query('DELETE FROM saradha_private.sms_daily_usage');
      const realFetch=globalThis.fetch,verifications=new Map();let calls=0,mode='ok';
      globalThis.fetch=async(url,options)=>{
        if(!String(url).startsWith('https://verify.twilio.com/')) return realFetch(url,options);
        calls++;const values=new URLSearchParams(options.body);
        if(mode==='failure')return new Response(JSON.stringify({code:20003,message:'Secret '+cfg.twilioAuthToken}),{status:401});
        if(String(url).endsWith('/Verifications')){
          const sid='VE'+randomBytes(16).toString('hex');verifications.set(sid,values.get('To'));
          return new Response(JSON.stringify({sid,account_sid:cfg.twilioAccountSid,service_sid:cfg.twilioServiceSid,to:values.get('To'),channel:'sms',status:'pending'}));
        }
        const sid=values.get('VerificationSid'),phone=verifications.get(sid);
        return new Response(JSON.stringify({sid,account_sid:cfg.twilioAccountSid,service_sid:cfg.twilioServiceSid,to:mode==='mismatch'?'+919000000099':phone,channel:'sms',status:values.get('Code')==='654321'?'approved':'pending'}));
      };
      const smsServer=createApp(pool,cfg).listen(0,'127.0.0.1');await new Promise(r=>smsServer.once('listening',r));cfg.origin=`http://127.0.0.1:${smsServer.address().port}`;
      try {
        const owner=new BrowserSession(cfg.origin),visitor=new BrowserSession(cfg.origin),outsider=new BrowserSession(cfg.origin);
        success(await owner.post('/api/auth/login',{space:'admin',username:'owner',password}));
        const pub=success(await owner.get('/api/config'));assert.equal(pub.localOtp,false);assert(!JSON.stringify(pub).includes(cfg.twilioAuthToken));
        const saved=success(await owner.post('/api/admin/customer',{name:'SMS trial fixture',phone:'9000000091'}));
        const request=success(await visitor.post('/api/auth/otp/request',{mobile:'9000000091'}));assert(!Object.hasOwn(request,'code'));
        assert.equal((await outsider.post('/api/auth/otp/verify',{code:'654321'})).status,401);
        mode='mismatch';assert.equal((await visitor.post('/api/auth/otp/verify',{code:'654321'})).status,401);
        mode='ok';assert.equal((await visitor.post('/api/auth/otp/verify',{code:'111111'})).status,401);
        success(await visitor.post('/api/auth/otp/verify',{code:'654321'}));
        assert.equal(success(await visitor.get('/api/user/bootstrap')).user.customer_id,saved.id);
        assert.equal((await visitor.post('/api/auth/otp/verify',{code:'654321'})).status,401);
        const proof=success(await owner.post('/api/admin/mobile-change-request',{id:saved.id,phone:'9000000092',reason:'Verified SMS trial fixture identity',identity_confirmed:true}));assert(!Object.hasOwn(proof,'code'));
        assert.equal((await owner.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:'111111'})).status,401);
        success(await owner.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:'654321'}));
        assert.equal((await visitor.get('/api/user/bootstrap')).status,401);
        success(await visitor.post('/api/auth/otp/request',{mobile:'9000000092'}));success(await visitor.post('/api/auth/otp/verify',{code:'654321'}));
        assert.equal(success(await visitor.get('/api/user/bootstrap')).user.customer_id,saved.id);
        // Send failure never reveals a local code and never installs a usable challenge.
        success(await owner.post('/api/admin/customer',{name:'SMS failure fixture',phone:'9000000093'}));
        mode='failure';const failed=await outsider.post('/api/auth/otp/request',{mobile:'9000000093'});assert.equal(failed.status,503);assert(!JSON.stringify(failed).includes(cfg.twilioAuthToken));assert(!failed.data?.code);
        assert.equal((await outsider.post('/api/auth/otp/verify',{code:'654321'})).status,401);
        mode='ok';const before=calls;
        success(await owner.post('/api/admin/customer',{name:'Not allowlisted fixture',phone:'9000000094'}));
        assert.equal((await outsider.post('/api/auth/otp/request',{mobile:'9000000094'})).status,403);assert.equal(calls,before);
        const unknown=success(await outsider.post('/api/auth/otp/request',{mobile:'9000000095'}));assert.equal(unknown.status,'mobileUnknown');assert.equal(calls,before);
      }finally{await new Promise(r=>smsServer.close(r));globalThis.fetch=realFetch;}
    });
    await t.test('Provider changes and expired SMS proofs cannot use local fallback or bypass five-attempt limits',async()=>{
      const cfg={...config,smsProvider:'twilio',twilioAllowedPhones:['+919000000096'],twilioDailyLimit:10,twilioAccountSid:'AC'+'1'.repeat(32),twilioServiceSid:'VA'+'2'.repeat(32),twilioAuthToken:'3'.repeat(32)};
      const person=success(await admin.post('/api/admin/customer',{name:'SMS limits fixture',phone:'9000000096'}));
      const auth=new AuthService(pool,cfg);let sends=0,checks=0;
      auth.twilio={send:async()=>{sends++;return {sid:'VE'+'7'.repeat(32),service:cfg.twilioServiceSid};},check:async()=>{checks++;return false;}};
      const makeResponse=()=>{const headers=[];return {headers,append:(name,value)=>headers.push(value)};};
      const req={ip:'sms-fixture',headers:{}};let res=makeResponse();
      await auth.requestOtp(req,res,{mobile:'9000000096'});const cookie=res.headers.find(x=>x.startsWith('sf_otp='));req.headers.cookie=cookie.split(';')[0];
      for(let n=0;n<5;n++)await assert.rejects(()=>auth.verifyOtp(req,makeResponse(),{code:'111111'}),e=>e.status===401);
      await assert.rejects(()=>auth.verifyOtp(req,makeResponse(),{code:'111111'}),e=>e.status===401);assert.equal(checks,5);
      await pool.query('DELETE FROM saradha_private.auth_attempts');
      res=makeResponse();await auth.requestOtp(req,res,{mobile:'9000000096'});req.headers.cookie=res.headers.find(x=>x.startsWith('sf_otp=')).split(';')[0];
      await pool.query("UPDATE saradha_private.otp_challenges SET expires_at=now()-interval '1 minute' WHERE user_id=(SELECT id FROM profiles WHERE customer_id=$1)",[person.id]);
      await assert.rejects(()=>auth.verifyOtp(req,makeResponse(),{code:'111111'}),e=>e.status===401);assert.equal(checks,5);
      await pool.query('DELETE FROM saradha_private.auth_attempts');
      res=makeResponse();await auth.requestOtp(req,res,{mobile:'9000000096'});req.headers.cookie=res.headers.find(x=>x.startsWith('sf_otp=')).split(';')[0];
      auth.config={...cfg,smsProvider:'local'};
      await assert.rejects(()=>auth.verifyOtp(req,makeResponse(),{code:'111111'}),e=>e.status===401);assert.equal(checks,5);assert.equal(sends,3);
      await pool.query('DELETE FROM saradha_private.auth_attempts');
      const localAuth=new AuthService(pool,{...config,smsProvider:'local'});res=makeResponse();
      const sample=await localAuth.requestOtp(req,res,{mobile:'9000000096'});req.headers.cookie=res.headers.find(x=>x.startsWith('sf_otp=')).split(';')[0];
      await pool.query("UPDATE saradha_private.otp_challenges SET otp_provider='legacy' WHERE user_id=(SELECT id FROM profiles WHERE customer_id=$1)",[person.id]);
      localAuth.config=cfg;localAuth.twilio=auth.twilio;
      await assert.rejects(()=>localAuth.verifyOtp(req,makeResponse(),{code:sample.code}),e=>e.status===401);assert.equal(checks,5);

    });
    await t.test('Render-generated secrets and HTTPS origin configure hosted Auth without enabling local OTP',async()=>{
      const key=randomBytes(32),setup=randomBytes(32).toString('base64');
      const env={DATABASE_URL:config.databaseUrl,NODE_ENV:'production',AUTH_MODE:'supabase',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_ANON_KEY:'fixture-publishable-key',SUPABASE_SERVICE_ROLE_KEY:'fixture-server-key',RENDER_EXTERNAL_HOSTNAME:'saradha-finance-fixture.onrender.com',HOST:'0.0.0.0',PORT:'10000',TOKEN_ENCRYPTION_KEY:key.toString('base64'),SETUP_KEY:setup,TRUST_PROXY:'true',DB_POOL_MAX:'3'};
      const hosted=loadConfig(env);
      assert.equal(hosted.origin,'https://saradha-finance-fixture.onrender.com');assert.equal(hosted.host,'0.0.0.0');assert.equal(hosted.port,10000);assert(hosted.encryptionKey.equals(key));assert(hosted.databaseSsl);assert.equal(hosted.databasePoolMax,3);
      const cipher=new AuthService(pool,hosted);assert.deepEqual(cipher.unseal(cipher.seal({example:'fixture'})),{example:'fixture'});
      assert.equal(loadConfig({...env,APP_ORIGIN:'https://finance.example.org'}).origin,'https://finance.example.org');
      for(const changes of [{TOKEN_ENCRYPTION_KEY:'a'.repeat(44)},{TOKEN_ENCRYPTION_KEY:'Zg=='},{RENDER_EXTERNAL_HOSTNAME:'example.org/secret'},{DB_POOL_MAX:'0'},{DB_POOL_MAX:'3.5'},{DB_POOL_MAX:'21'},{DB_SSL_CA_PEM:'invalid'},{DB_SSL_CA_PEM:'-----BEGIN CERTIFICATE----- fixture',DB_SSL_CA:'other-file'},{TRUST_PROXY:'all'},{AUTH_MODE:'local'},{SMS_PROVIDER:'twilio'}]) assert.throws(()=>loadConfig({...env,...changes}));
    });
    await t.test('Database connection parameters cannot replace certificate verification or exceed the configured pool',async()=>{
      const uri=new URL(config.databaseUrl);uri.searchParams.set('sslmode','no-verify');uri.searchParams.set('sslrootcert','untrusted.pem');uri.searchParams.set('ssl','false');
      const secured=createPool({...config,databaseUrl:uri.toString(),databaseSsl:true,databasePoolMax:3,databaseCa:'-----BEGIN CERTIFICATE-----\nfixture CA\n-----END CERTIFICATE-----'});
      try {
        assert.equal(secured.options.max,3);assert.equal(secured.options.ssl.rejectUnauthorized,true);assert(secured.options.ssl.ca.includes('-----BEGIN CERTIFICATE-----\nfixture CA\n-----END CERTIFICATE-----'));
        const sanitized=new URL(secured.options.connectionString);assert(!sanitized.searchParams.has('sslmode'));assert(!sanitized.searchParams.has('sslrootcert'));assert(!sanitized.searchParams.has('ssl'));assert.equal(sanitized.pathname,uri.pathname);assert.equal(sanitized.username,uri.username);
      }finally{await secured.end();}
    });
    await t.test('Hosted config hides secrets and proxy-aware rate limits separate client addresses',async()=>{
      const cfg={...config,production:true,authMode:'supabase',origin:'https://saradha-finance-fixture.onrender.com',trustProxy:1,smsProvider:'local',supabaseUrl:'https://fixture.supabase.co',supabaseAnonKey:'fixture-publishable-key',supabaseServiceKey:'fixture-server-key'};
      const hostServer=createApp(pool,cfg).listen(0,'127.0.0.1');await new Promise(r=>hostServer.once('listening',r));const url=`http://127.0.0.1:${hostServer.address().port}`;
      try {
        const data=await (await fetch(url+'/api/config')).json();assert.equal(data.data.authMode,'supabase');assert.equal(data.data.localOtp,false);assert(!JSON.stringify(data).includes('fixture-server-key'));assert(!JSON.stringify(data).includes(config.encryptionKey.toString('hex')));
        for(const ip of ['198.51.100.41','198.51.100.42']) {
          const response=await fetch(url+'/api/auth/login',{method:'POST',headers:{Origin:cfg.origin,'Content-Type':'application/json','X-Forwarded-For':ip},body:JSON.stringify({space:'employee',username:'missing.hosted.fixture',password:'Synthetic-password-2026!'})});assert.equal(response.status,401);
          const key=createHash('sha256').update(`password-ip||${ip}`).digest('hex');assert((await pool.query('SELECT 1 FROM saradha_private.auth_attempts WHERE attempt_key=$1',[key])).rowCount);
        }
        const blocked=await fetch(url+'/api/auth/login',{method:'POST',headers:{Origin:'http://localhost:8080','Content-Type':'application/json'},body:'{}'});assert.equal(blocked.status,403);
      }finally{await new Promise(r=>hostServer.close(r));}
    });
    await t.test('Hosted database TLS verifies the server certificate even when a URL attempts to disable verification',async t=>{
      if(!process.env.TEST_PG_TLS_CA)return t.skip('Set TEST_PG_TLS_CA and enable TLS on the test PostgreSQL server to run the TLS handshake check.');
      const certificate=await readFile(process.env.TEST_PG_TLS_CA,'utf8');
      const url=new URL(config.databaseUrl);url.searchParams.set('sslmode','no-verify');
      const trusted=createPool({...config,databaseUrl:url.toString(),databaseSsl:true,databaseCa:certificate,databasePoolMax:3});
      const untrusted=createPool({...config,databaseUrl:url.toString(),databaseSsl:true,databaseCa:undefined,databasePoolMax:1});
      try {
        assert.equal((await trusted.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0].ssl,true);
        await assert.rejects(()=>untrusted.query('SELECT 1'));
      }finally{await trusted.end();await untrusted.end();}
    });
    await t.test('Hosted Admin password login opens business APIs without an authenticator and still enforces sessions and CSRF',async()=>{
      const profile=(await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
      const originalProvider=AuthService.prototype.provider;
      const cfg={...config,production:true,authMode:'supabase',origin:'https://admin-password-fixture.onrender.com'};
      const claims=Buffer.from(JSON.stringify({sub:profile.auth_user_id,aal:'aal1'})).toString('base64url');
      const accessToken=`fixture.${claims}.signature`;
      AuthService.prototype.provider=function(){return {auth:{
        signInWithPassword:async input=>input.email===profile.login_email && input.password===password
          ? {data:{user:{id:profile.auth_user_id},session:{access_token:accessToken,refresh_token:'fixture-refresh',expires_at:Math.floor(Date.now()/1000)+3600}},error:null}
          : {data:{},error:{code:'invalid_credentials'}},
        getUser:async token=>({data:{user:{id:token===accessToken?profile.auth_user_id:'wrong-user'}},error:null})
      }};};
      // Local fixture profiles normally have no hosted email.
      await pool.query('UPDATE profiles SET login_email=$1 WHERE id=$2',['owner@example.test',profile.id]);profile.login_email='owner@example.test';
      const hostServer=createApp(pool,cfg).listen(0,'127.0.0.1');await new Promise(r=>hostServer.once('listening',r));
      const browser=new BrowserSession(`http://127.0.0.1:${hostServer.address().port}`);
      // The server sees HTTPS at the proxy; this test sends its configured Origin.
      browser.call=async(method,path,body,csrf=true)=>{
        const response=await fetch(browser.origin+path,{method,headers:{Origin:cfg.origin,'Content-Type':'application/json',Cookie:[...browser.cookies].map(([n,v])=>`${n}=${v}`).join('; '),...(csrf?{'X-CSRF-Token':browser.csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
        for(const c of response.headers.getSetCookie()){const [n,v]=c.split(';')[0].split('=');if(v)browser.cookies.set(n,v);else browser.cookies.delete(n);}
        const json=await response.json();if(json.data?.csrf)browser.csrf=json.data.csrf;return {status:response.status,...json,headers:response.headers};
      };
      try{
        assert.equal((await browser.get('/api/admin/bootstrap')).status,401);
        assert.equal((await browser.post('/api/auth/login',{space:'admin',username:'owner',password:'wrong-password'})).status,401);
        const login=success(await browser.post('/api/auth/login',{space:'admin',username:'owner',password}));assert.equal(login.mfaRequired,false);
        assert.equal(success(await browser.get('/api/auth/session?space=admin')).mfaRequired,false);
        success(await browser.get('/api/admin/bootstrap'));
        const tokenHash=createHash('sha256').update(browser.cookies.get('sf_session_admin')).digest('hex');
        await pool.query('UPDATE saradha_private.sessions SET mfa_verified=false WHERE token_hash=$1',[tokenHash]);
        success(await browser.get('/api/admin/bootstrap'));
        assert.equal((await browser.get('/api/employee/bootstrap')).status,401);
        assert.equal((await browser.post('/api/admin/customer',{name:'Rejected',phone:'9000000999'},false)).status,419);
        await pool.query("UPDATE saradha_private.sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[tokenHash]);
        assert.equal((await browser.get('/api/admin/bootstrap')).status,401);
      }finally{
        AuthService.prototype.provider=originalProvider;
        await pool.query('UPDATE profiles SET login_email=$1 WHERE id=$2',[null,profile.id]);
        await new Promise(r=>hostServer.close(r));
      }
    });
    await t.test('Hosted database RLS allows password-only Admin sessions and preserves identity restrictions',async()=>{
      const adminProfile=(await pool.query("SELECT * FROM profiles WHERE username='owner'")).rows[0];
      const db=await pool.connect();
      try {
        await db.query('BEGIN');await db.query('SET LOCAL ROLE authenticated');
        for(const aal of ['aal1','aal2']) {
          await db.query("SELECT set_config('request.jwt.claim.sub','',true)");
          await db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:adminProfile.auth_user_id,aal})]);
          const count=(await db.query('SELECT count(*) n FROM customers')).rows[0].n;
          assert(count>0);
        }
        await db.query("SELECT set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:'00000000-0000-0000-0000-000000000000',aal:'aal2'})]);
        assert.equal((await db.query('SELECT count(*) n FROM customers')).rows[0].n,0);
      }finally{await db.query('ROLLBACK');db.release();}
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
    await controlPool.query(`DROP DATABASE IF EXISTS "${restoreName}"`);
    await controlPool.query(`DROP DATABASE "${testName}"`);
    await controlPool.end();
  }
});
