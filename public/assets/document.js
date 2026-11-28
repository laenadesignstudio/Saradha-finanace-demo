'use strict';

const service = window.SaradhaAPI;
const params = new URLSearchParams(window.location.search);
const space = params.get('space');
const id = Number(params.get('id'));
const kind = params.get('kind');
const page = document.getElementById('demo-document');
const print = document.getElementById('print-document');
let language = 'ta';
try { if (localStorage.getItem('saradha-demo-language') === 'en') language = 'en'; } catch { /* Use the default language. */ }
document.documentElement.lang = language;
const t = key => window.SaradhaWorkspaceCopy[language][key];
const phrase = (ta, en) => language === 'ta' ? ta : en;
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const money = amount => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(amount / 100);
const date = value => value ? value.split('-').reverse().join('-') : '—';
const loanCode = number => `SF-LN-${String(number).padStart(6, '0')}`;
const detail = (label, value) => `<div class="detail"><span>${escape(label)}</span><b>${escape(value)}</b></div>`;

function header(settings, title) {
  const businessName = [settings.business_name, settings.branch.toUpperCase()].filter(Boolean).join(' – ');
  const contact = [settings.address, settings.phone].filter(Boolean).join('\n');
  return `<header class="receipt-brand">
    <img src="${'/assets/logo.jpg'}" alt=""><h2>${escape(businessName)}</h2>
    ${contact ? `<p>${escape(contact)}</p>` : ''}<h1>${escape(title)}</h1>
    <p class="document-kind">${''}</p>
  </header>`;
}

const identifier = (label, value) => `<div><span>${escape(label)}</span><b>${escape(value)}</b></div>`;

try {
  if (!Object.hasOwn(service.portalNames, space)) throw new Error('Open a document from one of the demo portals.');
  const view = kind === 'receipt' ? 'receipts' : 'emi';
  const login = service.signInPath(space, view);
  const account = service.signedInAccount(space);
  if (!account) {
    window.location.replace(login);
    throw new Error('Sign in to view this document.');
  }
  document.getElementById('return-portal').href = service.portalPath(space, view);
  const { settings } = await service.request(space, 'bootstrap');
  if (kind === 'receipt') {
    const receipt = await service.request(space, 'receipt', 'GET', {}, { id });
    const reference = `SF-RC-${String(receipt.id).padStart(7, '0')}`;
    page.innerHTML = header(settings, phrase('கடன் வசூல் ரசீது (Payment Receipt)', 'Payment receipt')) +
      (receipt.voided_at ? `<p class="notice">${phrase('இந்த மாதிரி ரசீது ரத்து செய்யப்பட்டது.', 'This receipt was voided.')}</p>` : '') +
      `<div class="receipt-identifiers">
        ${identifier(t('thReceiptNo'), reference)}${identifier(t('thDate'), date(receipt.payment_date))}
        ${identifier(t('thCustName'), receipt.customer_name)}${identifier(t('thLoanId'), loanCode(receipt.loan_id))}
      </div>
      ${detail(t('thEmiNum'), receipt.installment_nos.join(', '))}${detail(t('lblPaymentMode'), receipt.mode)}
      <div class="receipt-amount"><span>${phrase('பெறப்பட்ட தொகை', 'Amount received')}</span><strong>${money(receipt.amount_paise)}</strong></div>
      <p class="receipt-footer">${escape(settings.receipt_footer)}</p>
      <div class="signatures"><span>${phrase('வாடிக்கையாளர் கையொப்பம்', 'Customer signature')}</span>
      <span>${phrase('நிர்வாகி கையொப்பம்', 'Authorised signature')}</span></div>`;
  } else if (kind === 'schedule' || kind === 'closure') {
    const loan = await service.request(space, 'loan', 'GET', {}, { id });
    if (kind === 'closure' && loan.status !== 'COMPLETED') throw new Error('A closure certificate is available once all instalments are paid.');
    const rows = loan.schedule.map(item => `<tr><td>${item.installment_no}</td><td>${date(item.due_date)}</td><td>${money(item.amount_paise)}</td><td>${item.paid_payment_id ? 'Paid' : 'Pending'}</td></tr>`).join('');
    page.innerHTML = header(settings, kind === 'closure' ? 'Loan closure certificate' : 'Repayment schedule') +
      `<div class="document-summary">${detail('Customer', loan.customer_name)}${detail('Loan account', loanCode(loan.id))}${detail('Principal', money(loan.principal_paise))}${detail('Outstanding', money(loan.outstanding_paise))}</div><div class="table-wrap"><table><thead><tr><th>Instalment</th><th>Due date</th><th>Amount</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  } else {
    throw new Error('Choose a receipt or schedule from the service.');
  }
  print.disabled = false;
  print.textContent = phrase('அச்சிடு / PDF', 'Print / save PDF');
  document.getElementById('return-portal').textContent = phrase('தளத்திற்குத் திரும்பு', 'Return to portal');
  function checkDocumentSession() {
    const current = service.signedInAccount(space);
    if (current?.id === account.id) return true;
    page.replaceChildren();
    print.disabled = true;
    if (current) window.location.reload();
    else window.location.replace(login);
    return false;
  }
  print.addEventListener('click', () => { if (checkDocumentSession()) window.print(); });
  window.addEventListener('pageshow', event => { if (event.persisted) checkDocumentSession(); });
  window.addEventListener('storage', checkDocumentSession);
} catch (error) {
  page.innerHTML = `<h1>Document unavailable</h1><p>${escape(error.message)}</p>`;
}