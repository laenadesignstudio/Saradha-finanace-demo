let configuration;
let currentSession = null;
const portalNames = Object.freeze({ admin: 'Admin', employee: 'Employee', user: 'Customer' });

async function send(path, method = 'GET', body, csrf) {
  const response = await fetch(path, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json', ...(method === 'POST' ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf || '' } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) {
    const error = new Error(result.error || 'The request could not be completed.');
    error.status = response.status;
    throw error;
  }
  return result.data;
}

async function initialize(space) {
  configuration = await send('/api/config');
  if (space && Object.hasOwn(portalNames, space)) {
    try { currentSession = await send(`/api/auth/session?space=${space}`); }
    catch (error) { if (error.status !== 401) throw error; currentSession = null; }
  }
}

async function request(space, resource, method = 'GET', body = {}, params = {}) {
  const query = new URLSearchParams(params);
  try {
    return await send(`/api/${space}/${resource}${query.size ? `?${query}` : ''}`, method,
      method === 'POST' ? body : undefined, currentSession?.csrf);
  } catch (error) {
    if (error.status === 401) {
      currentSession = null;
      window.location.replace(signInPath(space));
    }
    if (error.status === 423) window.location.replace(portalPath(space, 'password'));
    if (error.status === 428) window.location.replace('/security.html');
    throw error;
  }
}

function previewLoan(value, start, rules, tenure = rules.tenure_months) {
  const term = Number(tenure);
  if (!/^\d+$/.test(String(tenure)) || !Number.isInteger(term) || term < 1 || term > 60) throw new Error('Enter a loan term from 1 to 60 whole months.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error('Enter a valid loan amount.');
  const [whole, fraction = ''] = String(value).split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  const date = new Date(`${start}T00:00:00Z`);
  if (!Number.isSafeInteger(amount) || !Number.isFinite(date.valueOf())) throw new Error('Enter a valid amount and start date.');
  const regular = Math.floor(amount / term);
  const fee = Number((BigInt(amount) * BigInt(rules.deduction_bps) + 5000n) / 10000n);
  const [year, month] = start.split('-').map(Number);
  return {
    principal_paise: amount, deduction_paise: fee, disbursed_paise: amount - fee, tenure_months: term,
    schedule: Array.from({ length: term }, (_, index) => ({
      installment_no: index + 1,
      due_date: new Date(Date.UTC(year, month + index, Number(rules.due_day))).toISOString().slice(0, 10),
      amount_paise: index === term - 1 ? amount - regular * index : regular,
    })),
  };
}

const portalPath = (space, view = '') => `/${space}/${view ? `?view=${encodeURIComponent(view)}` : ''}`;
const signInPath = (space, view = '') => `/${space}/login/${view ? `?view=${encodeURIComponent(view)}` : ''}`;

window.SaradhaAPI = Object.freeze({
  initialize, request, previewLoan, portalNames, portalPath, signInPath,
  get today() { return configuration.today; },
  get config() { return configuration; },
  signedInAccount(space) { return currentSession?.user.role === space ? currentSession.user : null; },
  async signIn(space, username, password) {
    currentSession = await send('/api/auth/login', 'POST', { space, username, password });
    return currentSession.mfaRequired ? 'mfa' : 'ok';
  },
  async signOut(space) {
    try { await send('/api/auth/logout', 'POST', { space }, currentSession?.csrf); }
    catch (error) { if (error.status !== 401) throw error; }
    currentSession = null;
  },
  requestCustomerOtp(mobile) { return send('/api/auth/otp/request', 'POST', { mobile }); },
  async verifyCustomerOtp(code) {
    currentSession = await send('/api/auth/otp/verify', 'POST', { code });
    return 'ok';
  },
  cancelCustomerOtp() {},
  async mfaStatus() { return send('/api/auth/mfa'); },
  async mfaEnroll() { return send('/api/auth/mfa/enroll', 'POST', {}, currentSession?.csrf); },
  async mfaVerify(factorId, code) { return send('/api/auth/mfa/verify', 'POST', { factor_id: factorId, code }, currentSession?.csrf); },
  setup(input) { return send('/api/auth/setup', 'POST', input); },
});
