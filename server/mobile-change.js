import { createHash,createHmac,randomBytes,randomInt,randomUUID,timingSafeEqual } from 'node:crypto';
import { transaction } from './db.js';
import { requireCondition,requireRole } from './errors.js';
import { integer,mobileNumber,text } from './validation.js';
import { audit,visibleCustomer } from './domain.js';
const hash = value => createHash('sha256').update(value).digest('hex');
const digest = (auth,token,code) => createHmac('sha256',auth.config.encryptionKey).update(`${token}|${code}`).digest('hex');
const queue = (client,id) => client.query('INSERT INTO saradha_private.auth_cleanup(auth_user_id) VALUES($1) ON CONFLICT DO NOTHING',[id]);

export async function cleanupMobileChanges(auth,force=false) {
  return transaction(auth.pool,async client => {
    const expired = (await client.query(`DELETE FROM saradha_private.mobile_changes m
      WHERE phone_verified_at IS NULL AND (expires_at<=now() OR NOT EXISTS(SELECT 1 FROM saradha_private.sessions s WHERE s.token_hash=m.session_hash AND s.expires_at>now())) RETURNING new_auth_id`)).rows;
    if(auth.config.authMode==='supabase') for(const row of expired) await queue(client,row.new_auth_id);
    // A provider identity currently mapped to a profile must never be deleted by an old job.
    await client.query('DELETE FROM saradha_private.auth_cleanup q WHERE EXISTS(SELECT 1 FROM profiles p WHERE p.auth_user_id=q.auth_user_id)');
    let pending=0;
    for(const row of (await client.query('SELECT * FROM saradha_private.auth_cleanup WHERE $1 OR retry_after<=now() LIMIT 10 FOR UPDATE', [force])).rows) {
      if(auth.config.authMode!=='supabase') continue;
      try {
        const result=await auth.provider(true).auth.admin.deleteUser(row.auth_user_id);
        if(result.error && result.error.status!==404 && result.error.code!=='user_not_found') throw result.error;
        await client.query('DELETE FROM saradha_private.auth_cleanup WHERE auth_user_id=$1',[row.auth_user_id]);
      } catch {
        await client.query("UPDATE saradha_private.auth_cleanup SET attempts=attempts+1,retry_after=now()+interval '5 minutes' WHERE auth_user_id=$1",[row.auth_user_id]);
        pending++;
      }
    }
    if(pending) console.error('Mobile identity cleanup pending',{count:pending});
    return { pending };
  },true);
}

async function available(client,phone,customerId) {
  const rows=await client.query(`SELECT c.id FROM customers c LEFT JOIN profiles p ON p.customer_id=c.id
    WHERE c.phone=$1 AND c.id<>$2`,[phone,customerId]);
  requireCondition(!rows.rowCount,409,'That mobile number already belongs to another customer login or is reserved.');
}

export async function startMobileChange(auth,actor,sessionHash,input) {
  requireRole(actor,'admin');
  requireCondition(input.identity_confirmed===true || input.identity_confirmed==='1',422,'Confirm that you checked the existing customer’s identity before approving a mobile change.');
  const id=integer(input.id,'customer'),phone=mobileNumber(input.phone),reason=text(input.reason,'reason for mobile change',300);
  requireCondition(reason.length>=5,422,'Enter a meaningful reason for this mobile change.');
  await auth.limit('mobile-change-admin',String(actor.id),'',10,900);
  const retryingVerified=(await auth.pool.query('SELECT customer_id FROM saradha_private.mobile_changes WHERE customer_id=$1 AND new_phone=$2 AND phone_verified_at IS NOT NULL',[id,phone])).rowCount>0;
  if(!retryingVerified) await auth.limit('mobile-change-phone',phone,'',1,60);
  await auth.retireExpiredCustomers({phone});
  const token=randomBytes(32).toString('hex'),code=String(randomInt(0,1000000)).padStart(6,'0');
  let created=null;
  try {
    return await transaction(auth.pool,async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`customer-login:${phone}`]);
      const customer=await visibleCustomer(client,actor,id,true);
      requireCondition(phone!==customer.phone,422,'Enter a different mobile number.');
      await available(client,phone,id);
      const profile=(await client.query("SELECT * FROM profiles WHERE customer_id=$1 AND role='user' FOR UPDATE",[id])).rows[0];
      const previous=(await client.query('SELECT * FROM saradha_private.mobile_changes WHERE customer_id=$1 FOR UPDATE',[id])).rows[0];
      if(previous?.phone_verified_at) {
        requireCondition(previous.new_phone===phone && previous.old_phone===customer.phone,409,'Finish the previously verified mobile change before starting a different one.');
        await client.query("UPDATE saradha_private.mobile_changes SET token_hash=$1,admin_id=$2,session_hash=$3,expires_at=now()+interval '5 minutes' WHERE customer_id=$4",[hash(token),actor.id,sessionHash,id]);
        return {request_id:token,verification_complete:true};
      }

      requireCondition(!retryingVerified,409,'The pending mobile change was already completed. Reload the customer record.');
      const other=await client.query('SELECT customer_id FROM saradha_private.mobile_changes WHERE new_phone=$1 AND customer_id<>$2',[phone,id]);
      requireCondition(!other.rowCount,409,'Verification of that mobile is already pending for another customer.');
      let newId=previous?.new_phone===phone && previous.session_hash===sessionHash ? previous.new_auth_id : null;
      if(!newId) {
        if(auth.config.authMode==='supabase') {
          const result=await auth.provider(true).auth.admin.createUser({phone,phone_confirm:false,user_metadata:{display_name:customer.name.slice(0,100)}});
          requireCondition(!result.error && result.data.user,409,'The new mobile cannot be verified yet. It may already have an authentication account.');
          created=result.data.user.id; newId=created;
        } else newId=randomUUID();
      }
      if(auth.config.authMode==='supabase') {
        const result=await auth.provider().auth.signInWithOtp({phone,options:{shouldCreateUser:false}});
        requireCondition(!result.error,503,'The verification SMS could not be sent. The existing mobile has not changed.');
        if(previous && previous.new_auth_id!==newId) await queue(client,previous.new_auth_id);
      }
      const sms=auth.config.smsProvider==='twilio'?await auth.twilio.send(phone):null;
      const otpProvider=auth.config.authMode==='supabase'?'supabase':sms?'twilio':'local';
      await client.query('DELETE FROM saradha_private.mobile_changes WHERE customer_id=$1',[id]);
      await client.query(`INSERT INTO saradha_private.mobile_changes(token_hash,customer_id,admin_id,session_hash,old_phone,new_phone,old_auth_id,new_auth_id,code_hash,reason,otp_provider,verification_sid,verification_service_sid)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,[hash(token),id,actor.id,sessionHash,customer.phone,phone,profile?.auth_user_id||null,newId,digest(auth,token,code),reason,otpProvider,sms?.sid||null,sms?.service||null]);
      await audit(client,actor,'customer.mobile_requested',`CUST-${id} / New mobile verification requested`);
      return {request_id:token,...(auth.config.authMode==='local'&&!sms?{code}:{})};
    });
  } catch(error) {
    if(created) {
      await auth.pool.query('INSERT INTO saradha_private.auth_cleanup(auth_user_id) VALUES($1) ON CONFLICT DO NOTHING',[created]);
      await cleanupMobileChanges(auth);
    }
    throw error;
  }
}

export async function verifyMobileChange(auth,actor,sessionHash,input) {
  requireRole(actor,'admin');
  const token=String(input.request_id||''),code=String(input.code||'');
  requireCondition(/^[a-f0-9]{64}$/.test(token)&&/^\d{6}$/.test(code),422,'Enter the current six-digit verification code.');
  const outcome=await transaction(auth.pool,async client => {
    const request=(await client.query(`SELECT *,expires_at>now() valid FROM saradha_private.mobile_changes WHERE token_hash=$1 FOR UPDATE`,[hash(token)])).rows[0];
    requireCondition(request && request.admin_id===actor.id && request.session_hash===sessionHash,403,'This verification belongs to a different Admin session or is no longer available.');
    requireCondition((request.valid || request.phone_verified_at)&&request.attempts<5,409,'Verification expired. Request a new code.');
    const customer=await visibleCustomer(client,actor,request.customer_id,true);
    const profile=(await client.query("SELECT * FROM profiles WHERE customer_id=$1 AND role='user' FOR UPDATE",[customer.id])).rows[0];
    requireCondition(customer.phone===request.old_phone && (profile?.auth_user_id||null)===request.old_auth_id,409,'The customer account changed. Start verification again.');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`customer-login:${request.new_phone}`]);
    await available(client,request.new_phone,customer.id);
    let valid=Boolean(request.phone_verified_at);
    const expectedProvider=auth.config.authMode==='supabase'?'supabase':auth.config.smsProvider==='twilio'?'twilio':'local';
    requireCondition(request.otp_provider==='legacy'?expectedProvider!=='twilio':request.otp_provider===expectedProvider,409,'SMS configuration changed. Request a new code.');
    if(valid) { /* Resume an already verified change for this Admin session. */ }
    else if(expectedProvider==='twilio') valid=await auth.twilio.check(request.verification_sid,request.verification_service_sid,request.new_phone,code);
    else if(auth.config.authMode==='local') valid=timingSafeEqual(Buffer.from(request.code_hash,'hex'),Buffer.from(digest(auth,token,code),'hex'));
    else {
      const result=await auth.provider().auth.verifyOtp({phone:request.new_phone,token:code,type:'sms'});
      valid=!result.error && result.data.user?.id===request.new_auth_id && result.data.session && mobileNumber(result.data.user.phone)===request.new_phone;
    }
    if(!valid) {
      await client.query("UPDATE saradha_private.mobile_changes SET attempts=attempts+1,expires_at=CASE WHEN attempts>=4 THEN now() ELSE expires_at END WHERE token_hash=$1",[hash(token)]);
      return false;
    }
    const mapped=await client.query('SELECT id FROM profiles WHERE auth_user_id=$1 AND customer_id IS DISTINCT FROM $2',[request.new_auth_id,customer.id]);
    requireCondition(!mapped.rowCount,409,'That verified identity is already linked to another account.');
    await client.query('UPDATE saradha_private.mobile_changes SET phone_verified_at=COALESCE(phone_verified_at,now()) WHERE customer_id=$1',[customer.id]);
    // Keep the original hosted identity so its password remains valid after a contact change.
    if(auth.config.authMode==='supabase') {
      try {
        const removed=await auth.provider(true).auth.admin.deleteUser(request.new_auth_id);
        requireCondition(!removed.error || removed.error.status===404 || removed.error.code==='user_not_found',503,'Verification identity cleanup is pending.');
        if(profile) {
          const updated=await auth.provider(true).auth.admin.updateUserById(profile.auth_user_id,{phone:request.new_phone,phone_confirm:true});
          requireCondition(!updated.error,503,'Authentication contact update is pending.');
        }
      } catch {
        // Commit proof before returning an error, allowing retry without another SMS.
        return {provider_pending:true};
      }
    }
    await client.query('UPDATE customers SET phone=$1 WHERE id=$2',[request.new_phone,customer.id]);
    if(profile) {
      await client.query('DELETE FROM saradha_private.sessions WHERE user_id=$1',[profile.id]);
      await client.query('DELETE FROM saradha_private.otp_challenges WHERE user_id=$1',[profile.id]);
      await client.query('UPDATE profiles SET session_version=session_version+1 WHERE id=$1',[profile.id]);
    }
    await client.query('DELETE FROM saradha_private.mobile_changes WHERE customer_id=$1',[customer.id]);
    await audit(client,actor,'customer.mobile_verified',`CUST-${customer.id} / New mobile verified. ${request.reason}`);
    return {id:customer.id};
  },true);
  requireCondition(!outcome?.provider_pending,503,'The verified mobile change is pending. Retry this verification, or reopen Change mobile for the same number. No further SMS proof is needed.');
  requireCondition(outcome,401,'The verification code is incorrect.');
  const cleanup=await cleanupMobileChanges(auth);
  return {...outcome,cleanup_pending:cleanup.pending};
}
