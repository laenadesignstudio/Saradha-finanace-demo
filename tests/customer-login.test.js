import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPool,migrate } from '../server/db.js';
import { loadConfig } from '../server/config.js';
import { createApp } from '../server/app.js';
import { startMobileChange,verifyMobileChange } from '../server/mobile-change.js';
import { AuthService,customerLoginId } from '../server/auth.js';

const source=process.env.TEST_DATABASE_URL;
assert(source && new URL(source).pathname.endsWith('_test'),'Use an isolated database ending in _test.');
const cfg=loadConfig({...process.env,DATABASE_URL:source,NODE_ENV:'test',AUTH_MODE:'local',SMS_PROVIDER:'local',APP_ORIGIN:'http://127.0.0.1:8080',TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('hex'),SETUP_KEY:randomBytes(32).toString('hex')});
const password='Customer-initial-password!';
class Session {
 constructor(origin){this.origin=origin;this.cookies=new Map();this.csrf='';}
 async call(method,path,body,csrf=true){
  const r=await fetch(this.origin+path,{method,headers:{Origin:this.origin,'Content-Type':'application/json',Cookie:[...this.cookies].map(([k,v])=>`${k}=${v}`).join('; '),...(csrf?{'X-CSRF-Token':this.csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  for(const cookie of r.headers.getSetCookie()){const [k,v]=cookie.split(';')[0].split('=');this.cookies.set(k,v);}
  const b=await r.json();if(b.data?.csrf)this.csrf=b.data.csrf;return {status:r.status,...b};
 }
 post(path,body,csrf=true){return this.call('POST',path,body,csrf)}
 get(path){return this.call('GET',path)}
}
const ok=r=>{assert.equal(r.status,200,JSON.stringify(r));return r.data};
const login=(s,space,username,pw=password)=>s.post('/api/auth/login',{space,username,password:pw});

test('Customer ID/password migration and full HTTP workflows',async t=>{
 const control=createPool(cfg);const name=`customer_${randomBytes(5).toString('hex')}_test`;
 await control.query(`CREATE DATABASE "${name}"`);const url=new URL(source);url.pathname='/'+name;
 const config={...cfg,databaseUrl:url.toString()};const pool=createPool(config);
 let server;
 try{
  await pool.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END $$");
  await migrate(pool);await migrate(pool);
  server=createApp(pool,config).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));config.origin=`http://127.0.0.1:${server.address().port}`;
  const admin=new Session(config.origin),employee=new Session(config.origin),a=new Session(config.origin),b=new Session(config.origin),stranger=new Session(config.origin);
  let employeeId,ca,cb,la,lb,receipt,profileA;
  await t.test('Installation, staff login and CSRF still work',async()=>{
   ok(await admin.post('/api/auth/setup',{setup_key:config.setupKey,username:'owner',display_name:'Owner',password,confirm_password:password}));
   ok(await login(admin,'admin','owner'));
   assert.equal((await stranger.get('/api/admin/bootstrap')).status,401);
   assert.equal((await admin.post('/api/admin/customer',{name:'Bad',phone:'9000000001'},false)).status,419);
   employeeId=ok(await admin.post('/api/admin/account',{role:'employee',username:'collector',display_name:'Collector',password})).id;
   ok(await login(employee,'employee','collector'));
  });
  await t.test('Staff saves customer records without automatic account creation',async()=>{
   ca=ok(await employee.post('/api/employee/customer',{name:'Customer A',phone:'9000000001'})).id;
   cb=ok(await admin.post('/api/admin/customer',{name:'Customer B',phone:'9000000002'})).id;
   assert.equal((await pool.query("SELECT count(*)::int n FROM profiles WHERE role='user'")).rows[0].n,0);
   assert.equal((await login(a,'user',customerLoginId(ca))).status,401);
   assert.equal((await employee.post('/api/employee/account',{role:'user',customer_id:ca,password,confirm_password:password})).status,403);
  });
  await t.test('Admin creates deterministic unique IDs; ignores forged username; stores hashed password',async()=>{
   const results=await Promise.all([admin.post('/api/admin/account',{role:'user',customer_id:ca,username:'SF2027999',password,confirm_password:password}),admin.post('/api/admin/account',{role:'user',customer_id:ca,password,confirm_password:password})]);
   assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
   profileA=results.find(r=>r.status===200).data.id;
   assert.equal(results.find(r=>r.status===200).data.username,`SF2027${ca}`);
   ok(await admin.post('/api/admin/account',{role:'user',customer_id:cb,password,confirm_password:password}));
   const stored=(await pool.query('SELECT password_hash FROM saradha_private.credentials WHERE user_id=$1',[profileA])).rows[0].password_hash;
   assert(stored.startsWith('scrypt$')&&!stored.includes(password));
   assert.equal((await admin.post('/api/admin/account',{role:'employee',username:'sf2027999',display_name:'Collision',password})).status,422);
  });
  await t.test('ID is stable and passwords are required; wrong portal is rejected',async()=>{
   assert.equal(customerLoginId(12),'SF202712');assert.throws(()=>customerLoginId('1 OR 1=1'));
   assert.equal((await login(stranger,'user',`SF2027${ca}`,'wrong')).status,401);
   assert.equal((await login(stranger,'employee',`SF2027${ca}`)).status,401);
   assert.equal((await login(stranger,'user','9000000001')).status,401);
   const response=ok(await login(a,'user',`SF2027${ca}`));assert.equal(response.user.username,`SF2027${ca}`);
   ok(await login(b,'user',`sf2027${cb}`));
   assert.equal((await a.get('/api/admin/bootstrap')).status,401);
  });
  await t.test('Old OTP endpoints cannot send or verify codes',async()=>{
   assert.equal((await stranger.post('/api/auth/otp/request',{mobile:'9000000001'})).status,404);
   assert.equal((await stranger.post('/api/auth/otp/verify',{code:'123456'})).status,404);
   assert.equal((await pool.query('SELECT count(*)::int n FROM saradha_private.otp_challenges')).rows[0].n,0);
  });
  await t.test('Loan terms, payment concurrency, receipts and customer ownership',async()=>{
   la=ok(await admin.post('/api/admin/loan',{customer_id:ca,amount:'50000',start_date:'2026-11-30',tenure_months:12})).id;
   lb=ok(await admin.post('/api/admin/loan',{customer_id:cb,amount:'100000',start_date:'2026-11-30'})).id;
   const loan=ok(await admin.get(`/api/admin/loan?id=${la}`));assert.equal(loan.schedule.length,12);assert.equal(loan.disbursed_paise,4200000);
   assert.equal(loan.schedule.reduce((n,i)=>n+i.amount_paise,0),loan.principal_paise);
   const input={loan_id:la,installment_id:loan.schedule[0].id,payment_date:'2026-12-05',mode:'Cash'};
   const paid=await Promise.all([employee.post('/api/employee/payment',input),employee.post('/api/employee/payment',input)]);
   assert.deepEqual(paid.map(r=>r.status).sort(),[200,409]);receipt=paid.find(r=>r.status===200).data.id;
   const own=ok(await a.get('/api/user/bootstrap'));assert.equal(own.loans.length,1);assert.equal(own.loans[0].id,la);
   assert.equal(ok(await a.get(`/api/user/receipt?id=${receipt}`)).id,receipt);
   assert.equal((await b.get(`/api/user/receipt?id=${receipt}`)).status,404);
   assert.equal((await a.get(`/api/user/loan?id=${lb}`)).status,404);
   assert.equal((await a.post('/api/user/payment',input)).status,403);
  });
  await t.test('Database RLS limits customer direct reads and blocks writes',async()=>{
   const uid=(await pool.query('SELECT auth_user_id FROM profiles WHERE id=$1',[profileA])).rows[0].auth_user_id;
   const c=await pool.connect();try{await c.query('BEGIN');await c.query('SET LOCAL ROLE authenticated');await c.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[uid]);
    const rows=(await c.query('SELECT id FROM loans')).rows;assert.deepEqual(rows.map(x=>x.id),[la]);
    await assert.rejects(c.query("UPDATE customers SET name='hack' WHERE id=$1",[ca]));
   }finally{await c.query('ROLLBACK');c.release()}
  });
  await t.test('Admin-only reset revokes sessions and forces a password change',async()=>{
   const reset={id:profileA,temporary_password:'Temporary-password-2027!',confirm_password:'Temporary-password-2027!',identity_confirmed:'1',reason:'Customer requested recovery'};
   assert.equal((await employee.post('/api/employee/account-password-reset',reset)).status,403);
   assert.equal((await a.post('/api/user/account-password-reset',reset)).status,403);
   ok(await admin.post('/api/admin/account-password-reset',reset));assert.equal((await a.get('/api/user/bootstrap')).status,401);
   assert.equal((await login(a,'user',customerLoginId(ca))).status,401);
   assert.equal(ok(await login(a,'user',customerLoginId(ca),reset.temporary_password)).user.must_change_password,true);
   assert.equal((await a.get('/api/user/bootstrap')).status,423);
   ok(await a.post('/api/user/password',{current_password:reset.temporary_password,new_password:'Changed-customer-password!',confirm_password:'Changed-customer-password!'}));
   assert.equal((await a.get('/api/user/bootstrap')).status,401);
   ok(await login(a,'user',customerLoginId(ca),'Changed-customer-password!'));
   assert.equal(ok(await a.get('/api/user/bootstrap')).loans[0].id,la);
  });
  await t.test('Disable and re-enable preserve ID and revoke old sessions',async()=>{
   ok(await admin.post('/api/admin/account-update',{id:profileA,active:false}));assert.equal((await a.get('/api/user/bootstrap')).status,401);
   assert.equal((await login(a,'user',customerLoginId(ca),'Changed-customer-password!')).status,401);
   ok(await admin.post('/api/admin/account-update',{id:profileA,active:true}));ok(await login(a,'user',customerLoginId(ca),'Changed-customer-password!'));
  });
  await t.test('Admin mobile edit keeps same login ID, password and identity',async()=>{
   const before=(await pool.query('SELECT auth_user_id,username FROM profiles WHERE id=$1',[profileA])).rows[0];
   const proof=ok(await admin.post('/api/admin/mobile-change-request',{id:ca,phone:'9000000011',reason:'Contact number corrected',identity_confirmed:'1'}));
   assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1',[ca])).rows[0].phone,'+919000000001');
   assert.equal((await stranger.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:proof.code})).status,401);
   ok(await admin.post('/api/admin/mobile-change-verify',{request_id:proof.request_id,code:proof.code}));
   assert.equal((await a.get('/api/user/bootstrap')).status,401);
   assert.deepEqual((await pool.query('SELECT auth_user_id,username FROM profiles WHERE id=$1',[profileA])).rows[0],before);
   ok(await login(a,'user',customerLoginId(ca),'Changed-customer-password!'));
  });
  await t.test('Deleted customer login fails; restore preserves password and own history',async()=>{
   const c=ok(await admin.post('/api/admin/customer',{name:'Trash customer',phone:'9000000033'})).id;
   const account=ok(await admin.post('/api/admin/account',{role:'user',customer_id:c,password,confirm_password:password}));
   const session=new Session(config.origin);ok(await login(session,'user',account.username));
   ok(await admin.post('/api/admin/trash',{kind:'customer',id:c}));assert.equal((await session.get('/api/user/bootstrap')).status,401);
   assert.equal((await login(session,'user',account.username)).status,401);
   ok(await admin.post('/api/admin/restore',{kind:'customer',id:c}));ok(await login(session,'user',account.username));
  });
  await t.test('Existing OTP profiles receive a password without replacing identity or customer ID',async()=>{
   const c=ok(await admin.post('/api/admin/customer',{name:'Legacy customer',phone:'9000000044'})).id;
   const profile=(await pool.query("INSERT INTO profiles(username,display_name,role,customer_id) VALUES($1,'Legacy','user',$2) RETURNING *",[`sf2027${c}`,c])).rows[0];
   const account=ok(await admin.post('/api/admin/account',{role:'user',customer_id:c,password,confirm_password:password}));assert.equal(account.id,profile.id);
   assert.equal((await pool.query('SELECT auth_user_id FROM profiles WHERE id=$1',[profile.id])).rows[0].auth_user_id,profile.auth_user_id);
   const session=new Session(config.origin);ok(await login(session,'user',customerLoginId(c)));
  });
  await t.test('Customer IDs and accounts appear in admin list without credential disclosure',async()=>{
   const accounts=ok(await admin.get('/api/admin/accounts'));assert(accounts.some(x=>x.id===profileA&&x.customer_password_ready));
   assert(!JSON.stringify(accounts).includes('password_hash'));assert(!JSON.stringify(accounts).includes(password));
   const log=(await pool.query("SELECT action FROM audit_log WHERE action='customer.password_reset'")).rows;assert(log.length);
  });
  await t.test('Login attempt limits apply to customer passwords',async()=>{
   for(let i=0;i<5;i++)assert.equal((await login(stranger,'user','SF202799999','invalid')).status,401);
   assert.equal((await login(stranger,'user','SF202799999','invalid')).status,429);
  });
  await t.test('Supabase adapter uses phone/password and never requests an OTP',async()=>{
   const auth=new AuthService(pool,{...config,authMode:'supabase'});const id=randomUUID();let creation;
   auth.provider=()=>({auth:{admin:{createUser:async input=>(creation=input,{data:{user:{id}},error:null})}}});
   const p=await auth.provision({password},{id:123,name:'Hosted',phone:'+919000000123'});
   assert.equal(p.username,'sf2027123');assert.equal(creation.password,password);assert.equal(creation.phone_confirm,true);
   const existing=(await pool.query('SELECT * FROM profiles WHERE id=$1',[profileA])).rows[0];let credentials;
   auth.provider=()=>({auth:{signInWithPassword:async input=>{credentials=input;return {data:{user:{id:existing.auth_user_id},session:{access_token:'token',refresh_token:'refresh',expires_at:Math.floor(Date.now()/1000)+3600}},error:null}}}});
   const result=await auth.login({ip:'127.0.0.2'},{append(){}},{space:'user',username:customerLoginId(ca),password:'Changed-customer-password!'});
   assert.equal(credentials.phone,'+919000000011');assert.equal(result.user.customer_id,ca);assert.equal(credentials.email,undefined);
  });
  await t.test('Hosted contact verification keeps original password identity and retries uncertain updates without new SMS',async()=>{
   const actor=(await pool.query("SELECT * FROM profiles WHERE role='admin'")).rows[0];
   const original=(await pool.query('SELECT * FROM profiles WHERE id=$1',[profileA])).rows[0];
   const auth=new AuthService(pool,{...config,authMode:'supabase'});let candidateId=randomUUID(),fail=true,sends=0;const deleted=[];const updated=[];
   const mock={auth:{admin:{createUser:async()=>({data:{user:{id:candidateId}},error:null}),deleteUser:async id=>{deleted.push(id);return {error:null}},updateUserById:async(id,fields)=>{updated.push({id,fields});return fail?{error:{message:'timeout'}}:{error:null}}},signInWithOtp:async()=>{sends++;return {error:null}},verifyOtp:async()=>({error:null,data:{user:{id:candidateId,phone:'+919000000077'},session:{access_token:'proof'}}})}};
   auth.provider=()=>mock;
   const session=(await pool.query("SELECT token_hash FROM saradha_private.sessions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1",[actor.id])).rows[0].token_hash;
   const proof=await startMobileChange(auth,actor,session,{id:ca,phone:'9000000077',identity_confirmed:'1',reason:'Existing approved contact change'});
   await assert.rejects(verifyMobileChange(auth,actor,session,{request_id:proof.request_id,code:'123456'}),/pending/);
   assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1',[ca])).rows[0].phone,'+919000000011');
   assert((await pool.query('SELECT phone_verified_at FROM saradha_private.mobile_changes WHERE customer_id=$1',[ca])).rows[0].phone_verified_at);
   fail=false;
   const retry=await startMobileChange(auth,actor,session,{id:ca,phone:'9000000077',identity_confirmed:'1',reason:'Retry approved contact change'});assert.equal(retry.verification_complete,true);assert.equal(sends,1);
   await verifyMobileChange(auth,actor,session,{request_id:retry.request_id,code:'000000'});
   assert(deleted.every(id=>id===candidateId));assert(updated.every(item=>item.id===original.auth_user_id&&!('password' in item.fields)));
   assert.equal((await pool.query('SELECT auth_user_id FROM profiles WHERE id=$1',[profileA])).rows[0].auth_user_id,original.auth_user_id);
   assert.equal((await pool.query('SELECT phone FROM customers WHERE id=$1',[ca])).rows[0].phone,'+919000000077');
   ok(await login(a,'user',customerLoginId(ca),'Changed-customer-password!'));
  });
  await t.test('Customer reset expires; provider failure leaves access restricted',async()=>{
   const auth=new AuthService(pool,{...config,authMode:'supabase'});
   auth.provider=()=>({auth:{admin:{updateUserById:async()=>({error:{message:'unavailable'}})}}});
   const actor=(await pool.query("SELECT * FROM profiles WHERE role='admin'")).rows[0];
   await assert.rejects(auth.resetAccountPassword(actor,{id:profileA,temporary_password:'Another-temporary-password!',confirm_password:'Another-temporary-password!',identity_confirmed:true,reason:'Provider failure test'}),/could not be confirmed/);
   const profile=(await pool.query('SELECT must_change_password,temporary_password_expires_at FROM profiles WHERE id=$1',[profileA])).rows[0];assert(profile.must_change_password&&new Date(profile.temporary_password_expires_at)<=new Date());
   assert.equal((await login(a,'user',customerLoginId(ca),'Changed-customer-password!')).status,401);
  });
 }finally{
  if(server)await new Promise(r=>server.close(r));await pool.end();await control.query(`DROP DATABASE "${name}"`);await control.end();
 }
});
