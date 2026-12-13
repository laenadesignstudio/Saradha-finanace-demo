// Disposable local sample data only. This must never seed a live installation.
const env=process.env;
const base=env.SARADHA_REVIEW_BASE_URL || 'http://127.0.0.1:8080';
const validBase=/^http:\/\/127\.0\.0\.1:\d+$/.test(base);
if(env.SARADHA_REVIEW_MODE!=='1' || env.AUTH_MODE!=='local' || env.NODE_ENV!=='development' ||
   env.APP_ORIGIN!=='http://127.0.0.1:8081' || new URL(env.DATABASE_URL).pathname!=='/saradha_review' || !validBase) {
  throw new Error('Sample data is restricted to the isolated local review configuration.');
}
const cookies=new Map();let csrf='';
async function call(path,body) {
 const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Origin:env.APP_ORIGIN,'Content-Type':'application/json','X-CSRF-Token':csrf,Cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join('; ')},...(body===undefined?{}:{body:JSON.stringify(body)})});
 for(const cookie of response.headers.getSetCookie()){const [key,value]=cookie.split(';')[0].split('=');cookies.set(key,value);}
 const result=await response.json();if(!response.ok || !result.ok)throw new Error(result.error||'Review setup failed.');
 if(result.data?.csrf)csrf=result.data.csrf;return result.data;
}
const config=await call('/api/config');
if(config.initialized) { console.log('Using your existing review workspace; no sample data or passwords were overwritten.'); }
else {
 await call('/api/auth/setup',{setup_key:env.SETUP_KEY,username:'review.admin',display_name:'Review administrator',password:'ReviewAdmin-2027!',confirm_password:'ReviewAdmin-2027!'});
 await call('/api/auth/login',{space:'admin',username:'review.admin',password:'ReviewAdmin-2027!'});
 const employee=await call('/api/admin/account',{role:'employee',username:'review.employee',display_name:'Review employee',password:'ReviewStaff-2027!'});
 const first=await call('/api/admin/customer',{name:'Sample customer one',phone:'9000000001',address:'Sample address for testing',assigned_employee_id:employee.id});
 const second=await call('/api/admin/customer',{name:'Sample customer two',phone:'9000000002',address:'Second sample address',assigned_employee_id:employee.id});
 for(const customer of [first,second])await call('/api/admin/account',{role:'user',customer_id:customer.id,password:'ReviewCustomer-2027!',confirm_password:'ReviewCustomer-2027!'});
 const loan=await call('/api/admin/loan',{customer_id:first.id,amount:'50000',start_date:'2026-10-01'});
 await call('/api/admin/loan',{customer_id:second.id,amount:'100000',start_date:'2026-10-01',tenure_months:12});
 const detail=await call(`/api/admin/loan?id=${loan.id}`);
 await call('/api/admin/payment',{loan_id:loan.id,installment_id:detail.schedule[0].id,payment_date:config.today,mode:'Cash'});
 console.log('Review ready: sample accounts, two customers, two loans and one payment receipt created.');
}
