import { AppError, requireCondition } from './errors.js';

// This adapter is only for a local, allowlisted SMS trial. Hosted Auth uses Supabase's provider.
export class TwilioVerify {
  constructor(pool,config,transport=fetch) { this.pool=pool;this.config=config;this.transport=transport; }
  allowed(phone) {
    requireCondition(this.config.authMode==='local' && this.config.smsProvider==='twilio',503,'SMS trial is not configured.');
    requireCondition(this.config.twilioAllowedPhones.includes(phone),403,'This number is not enabled for the SMS trial. Ask Admin to add a Twilio-verified test number.');
  }
  async call(path,values) {
    let response,data;
    try {
      response=await this.transport(`https://verify.twilio.com/v2/Services/${this.config.twilioServiceSid}/${path}`,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{Authorization:`Basic ${Buffer.from(`${this.config.twilioAccountSid}:${this.config.twilioAuthToken}`).toString('base64')}`,'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams(values).toString()
      });
      data=await response.json();
    } catch { throw new AppError(503,'SMS verification service is unavailable. Please retry later.'); }
    if(!response.ok) {
      if(path==='VerificationCheck' && [20404,60202,60203].includes(data.code)) return null;
      // Never return the provider's raw message, token, number or response body to the browser/logs.
      throw new AppError(response.status===429?429:503,`SMS service could not complete the request${Number.isInteger(data.code)?` (Twilio ${data.code})`:''}. Check the trial account or try later.`);
    }
    return data;
  }
  matches(data,phone) {
    return data && /^VE[0-9a-f]{32}$/i.test(data.sid) && data.account_sid===this.config.twilioAccountSid && data.service_sid===this.config.twilioServiceSid && data.to===phone && data.channel==='sms';
  }
  async send(phone) {
    this.allowed(phone);
    // Reserve before the external call. Failed/uncertain sends also count to bound possible spend.
    const reserved=await this.pool.query(`INSERT INTO saradha_private.sms_daily_usage(day,attempts)
      VALUES((now() AT TIME ZONE 'Asia/Kolkata')::date,1)
      ON CONFLICT(day) DO UPDATE SET attempts=sms_daily_usage.attempts+1
      WHERE sms_daily_usage.attempts<$1 RETURNING attempts`,[this.config.twilioDailyLimit]);
    requireCondition(reserved.rowCount,429,'The local SMS trial daily limit has been reached. Try tomorrow.');
    const data=await this.call('Verifications',{To:phone,Channel:'sms'});
    requireCondition(this.matches(data,phone) && data.status==='pending',503,'SMS provider response could not be confirmed. Request a new code later.');
    return {sid:data.sid,service:this.config.twilioServiceSid};
  }
  async check(sid,service,phone,code) {
    this.allowed(phone);
    requireCondition(/^VE[0-9a-f]{32}$/i.test(String(sid)) && service===this.config.twilioServiceSid,401,'The SMS request changed or expired. Request a new code.');
    const data=await this.call('VerificationCheck',{VerificationSid:sid,Code:code});
    return !!(this.matches(data,phone) && data.sid===sid && data.status==='approved');
  }
}
