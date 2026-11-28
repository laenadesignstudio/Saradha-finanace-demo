import { readFileSync } from 'node:fs';

export function loadConfig(environment = process.env) {
  const production = environment.NODE_ENV === 'production';
  const authMode = environment.AUTH_MODE || 'local';
  const renderHost=environment.RENDER_EXTERNAL_HOSTNAME;
  if(renderHost && !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.onrender\.com$/.test(renderHost)) throw new Error('Invalid Render hostname. Set APP_ORIGIN explicitly for a custom domain.');
  const origin = environment.APP_ORIGIN || (renderHost ? `https://${renderHost}` : 'http://localhost:8080');
  const encryptionKey = environment.TOKEN_ENCRYPTION_KEY || '';
  if (!environment.DATABASE_URL) throw new Error('Set DATABASE_URL before starting the application.');
  if (!['local', 'supabase'].includes(authMode)) throw new Error('AUTH_MODE must be local or supabase.');
  const keyBytes=/^[a-f0-9]{64}$/i.test(encryptionKey)?Buffer.from(encryptionKey,'hex'):/^[A-Za-z0-9+/]{43}=$/.test(encryptionKey)?Buffer.from(encryptionKey,'base64'):null;
  if(!keyBytes || keyBytes.length!==32 || (!/^[a-f0-9]{64}$/i.test(encryptionKey) && keyBytes.toString('base64')!==encryptionKey)) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 random bytes encoded as 64 hexadecimal characters or canonical base64.');
  if (new URL(origin).origin !== origin) throw new Error('APP_ORIGIN must be an origin without a path or trailing slash.');
  if (production && (authMode !== 'supabase' || !origin.startsWith('https://'))) {
    throw new Error('Production requires Supabase authentication and an HTTPS APP_ORIGIN.');
  }
  if (authMode === 'local' && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) {
    throw new Error('Local authentication requires a loopback APP_ORIGIN.');
  }
  if (authMode === 'supabase' && (!environment.SUPABASE_URL || !environment.SUPABASE_ANON_KEY || !environment.SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error('Set the Supabase URL, publishable/anon key and server service-role key.');
  }
  const smsProvider=environment.SMS_PROVIDER || 'local';
  if(!['local','twilio'].includes(smsProvider)) throw new Error('SMS_PROVIDER must be local or twilio.');
  const twilioAllowedPhones=(environment.TWILIO_ALLOWED_PHONES||'').split(',').map(x=>x.trim()).filter(Boolean);
  const twilioDailyLimit=Number(environment.TWILIO_DAILY_LIMIT || 10);
  if(smsProvider==='twilio') {
    if(authMode!=='local' || production) throw new Error('Direct Twilio trial is restricted to loopback local mode. Configure SMS through Supabase for hosting.');
    if(!/^AC[0-9a-f]{32}$/i.test(environment.TWILIO_ACCOUNT_SID||'') || !/^VA[0-9a-f]{32}$/i.test(environment.TWILIO_VERIFY_SERVICE_SID||'') || !/^[0-9a-f]{32}$/i.test(environment.TWILIO_AUTH_TOKEN||'')) throw new Error('Set valid Twilio Account SID, Verify Service SID and Auth Token privately.');
    if(!twilioAllowedPhones.length || twilioAllowedPhones.length>5 || twilioAllowedPhones.some(x=>!/^\+91[6-9]\d{9}$/.test(x))) throw new Error('Allowlist 1–5 verified Indian test mobile numbers with +91.');
    if(!Number.isInteger(twilioDailyLimit) || twilioDailyLimit<1 || twilioDailyLimit>50) throw new Error('Set TWILIO_DAILY_LIMIT between 1 and 50.');
  }
  const databasePoolMax=Number(environment.DB_POOL_MAX || (production?3:10));
  if(!Number.isInteger(databasePoolMax) || databasePoolMax<1 || databasePoolMax>20) throw new Error('DB_POOL_MAX must be a whole number from 1 to 20.');
  if(environment.DB_SSL_CA && environment.DB_SSL_CA_PEM) throw new Error('Set either DB_SSL_CA or DB_SSL_CA_PEM, not both.');
  if(environment.DB_SSL_CA_PEM && !environment.DB_SSL_CA_PEM.includes('-----BEGIN CERTIFICATE-----')) throw new Error('DB_SSL_CA_PEM must contain a PEM certificate.');
  if(environment.TRUST_PROXY && !['true','false'].includes(environment.TRUST_PROXY)) throw new Error('TRUST_PROXY must be true or false.');
  return {
    databasePoolMax, trustProxy:environment.TRUST_PROXY==='true'?1:false,
    smsProvider, twilioAllowedPhones, twilioDailyLimit,
    twilioAccountSid:environment.TWILIO_ACCOUNT_SID,
    twilioServiceSid:environment.TWILIO_VERIFY_SERVICE_SID,
    twilioAuthToken:environment.TWILIO_AUTH_TOKEN,
    production, authMode, origin,
    databaseUrl: environment.DATABASE_URL,
    databaseSsl: production || environment.DB_SSL === 'true',
    databaseCa: environment.DB_SSL_CA_PEM || (environment.DB_SSL_CA ? readFileSync(environment.DB_SSL_CA, 'utf8') : undefined),
    encryptionKey: keyBytes,
    setupKey: environment.SETUP_KEY || '',
    host: environment.HOST || '127.0.0.1',
    port: Number(environment.PORT || 8080),
    supabaseUrl: environment.SUPABASE_URL,
    supabaseAnonKey: environment.SUPABASE_ANON_KEY,
    supabaseServiceKey: environment.SUPABASE_SERVICE_ROLE_KEY,
    sessionMinutes: 30,
  };
}
