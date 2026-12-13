'use strict';

const workspace = window.SaradhaWorkspace;
const service = window.SaradhaAPI;
const space = workspace.space;
const today = service.today;
const requestedView = new URLSearchParams(window.location.search).get('view') || '';
const isAdmin = space === 'admin';
const isStaff = space !== 'user';
const t = workspace.text;
const icon = workspace.icon;
const phrase = (ta, en) => workspace.language() === 'ta' ? ta : en;
const state = {
  page: 'overview', adminSection: 'overview', collectionMonth: today.slice(0, 7),
  scheduleLoan: null, closingLoan: null, customers: [], loans: [], payments: [],
  collections: [], accounts: [], trash: [], 'financial-checks': [], 'auth-cleanup': {pending:0}, settings: {}
};
const content = document.getElementById('page-content');
const dialog = document.getElementById('app-dialog');
const formatMoney = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2
});
const money = paise => formatMoney.format(Number(paise || 0) / 100);
const decimal = paise => (Number(paise || 0) / 100).toFixed(2);
const loanCode = id => 'SF-LN-' + String(id).padStart(6, '0');
const receiptCode = id => 'SF-RC-' + String(id).padStart(7, '0');
const date = value => value ? String(value).slice(0, 10).split('-').reverse().join('-') : '—';
const sameId = (left, right) => Number(left) === Number(right);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const byId = (records, id) => records.find(record => sameId(record.id, id));
const sum = (records, field) => records.reduce((total, record) => total + Number(record[field]), 0);

let toastTimer;
function toast(message) {
  const notice = document.getElementById('toast');
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notice.hidden = true; }, 5000);
}

function api(resource, method = 'GET', body = null, params = {}) {
  return service.request(space, resource, method, body, params);
}

function button(label, action, id = '', attributes = '', secondary = true) {
  return `<button type="button" class="button ${secondary ? 'secondary ' : ''}small-button" data-action="${action}" data-id="${esc(id)}" ${attributes}>${esc(label)}</button>`;
}

function navButton(label, page, classes = 'button small-button', glyph = '') {
  return `<button type="button" class="${classes}" data-page="${page}">${glyph ? icon(glyph) : ''}${esc(label)}</button>`;
}

function details(label, value) {
  return `<div class="detail"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
}

function table(headers, rows, empty = t('noRecords')) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map(label => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead>
    <tbody>${rows || `<tr><td colspan="${headers.length}" class="empty">${esc(empty)}</td></tr>`}</tbody></table></div>`;
}

function panel(title, subtitle, body, actions = '', classes = '') {
  return `<section class="panel ${classes}"><div class="panel-head"><div><h2>${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>${actions}</div>${body}</section>`;
}

function directory(title, subtitle, contents, tools = '') {
  return panel(title, subtitle, '', tools, 'section-heading') +
    `<section class="panel list-panel">${contents}</section>`;
}

function field(label, name, value = '', type = 'text', attributes = '') {
  return `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" ${attributes}></label>`;
}

function select(label, name, options, value = '') {
  return `<label>${esc(label)}<select name="${name}">${optionList(options, value)}</select></label>`;
}

function optionList(options, selected) {
  return options.map(([value, label]) =>
    `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

function searchField(label, id) {
  return `<input type="search" id="${id}" placeholder="${esc(label)}" aria-label="${esc(label)}" data-table-filter>`;
}

function form(kind, body, submit, formClass = 'form-grid') {
  return `<form data-kind="${kind}"><div class="${formClass}">${body}</div><div class="error" data-form-error role="alert"></div>
    <div class="actions"><button class="button" type="submit">${esc(submit)}</button></div></form>`;
}

function openDialog(title, html) {
  document.getElementById('dialog-title').textContent = title;
  document.getElementById('dialog-content').innerHTML = html;
  if (!dialog.open) dialog.showModal();
}

function printLink(kind, id, label = t('printPdf')) {
  return `<a class="button secondary small-button" href="/document.html?kind=${kind}&amp;space=${space}&amp;id=${Number(id)}" target="_blank" rel="noopener">${esc(label)}</a>`;
}

async function refresh() {
  const resources = ['bootstrap', ...(isStaff ? ['collections'] : []), ...(isAdmin ? ['accounts', 'activity', 'trash', 'financial-checks', 'auth-cleanup'] : [])];
  const data = await Promise.all(resources.map(resource => api(resource)));
  Object.assign(state, data[0]);
  for (let index = 1; index < resources.length; index++) state[resources[index]] = data[index];
  const { business_name: name, branch } = state.settings;
  document.getElementById('header-business').textContent = branch ? `${name} – ${branch.toUpperCase()}` : name;
  document.getElementById('workspace-account').textContent = state.user.display_name;
  workspace.setRules(state.settings);
}

const sideNav = [...document.querySelectorAll('#sidebar [data-page]')];
const available = new Set(sideNav.map(item => item.dataset.page));
if (isAdmin) available.add('loans');

function navigate(page) {
  if (state.user?.must_change_password) page = 'password';
  if (!available.has(page)) page = 'overview';
  state.page = page;
  const sidebarPage = page === 'loans' ? 'admin' : page;
  for (const item of sideNav) {
    const active = item.dataset.page === sidebarPage;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  setMenu(false);
  document.getElementById('page-title').textContent =
    sideNav.find(item => item.dataset.page === sidebarPage).textContent.trim();
  const views = {
    overview: renderOverview, customers: renderCustomers, 'new-loan': renderNewLoan,
    collections: renderCollections, overdue: renderOverdue, receipts: renderReceipts,
    emi: renderEmi, foreclosure: renderForeclosure, data: renderData,
    admin: renderAdmin, loans: renderLoans, password: renderAccount
  };
  views[page]();
  document.getElementById('workspace-main').scrollTop = 0;
}

function loanStatus(loan) {
  return loan.status === 'COMPLETED'
    ? `<span class="pill closed">${t('completed')}</span>`
    : `<span class="pill">${t('active')}</span>`;
}

function stat(label, value, glyph, tone = '') {
  return `<div class="classic-stat">
    <div><div class="classic-stat-label">${esc(label)}</div><strong class="stat-${tone}">${value}</strong></div>
    <span class="classic-stat-icon ${tone}">${icon(glyph)}</span>
  </div>`;
}

function dueBadge(day) {
  if (day === 5) return t('dueBadge');
  return phrase(`மாதம் ${day}-ஆம் தேதி கெடு`, `Due on day ${day} each month`);
}

function renderOverview() {
  const paid = sum(state.payments.filter(payment => !payment.voided_at), 'amount_paise');
  const outstanding = sum(state.loans, 'outstanding_paise');
  const activeCount = state.loans.filter(loan => loan.status === 'ACTIVE').length;
  const cards = [
    stat(t(isStaff ? 'totalCustomers' : 'totalLoans'), isStaff ? state.customers.length : state.loans.length, 'users'),
    stat(t('activeLoans'), activeCount, 'hand-holding-dollar', 'green'),
    stat(t(isStaff ? 'collectedAmount' : 'totalPaid'), money(paid), 'circle-check', 'paid'),
    stat(t('pendingAmount'), money(outstanding), 'clock', 'rose')
  ].join('');
  const recent = [...state.loans].sort((left, right) => right.id - left.id).slice(0, 5);
  const rows = recent.map(loan => `<tr>
    <td><button class="text-action" type="button" data-action="loan-details" data-id="${loan.id}">${loanCode(loan.id)}</button></td>
    <td>${esc(loan.customer_name)}</td><td>${money(loan.principal_paise)}</td>
    <td>${money(loan.disbursed_paise)}</td><td>${money(loan.schedule[0]?.amount_paise)}</td><td>${loanStatus(loan)}</td>
  </tr>`).join('');
  const recentTable = table(['thLoanId','thCustomer','thLoanAmount','thDisbursed','thEmi','thStatus'].map(t), rows, t('noLoans'));
  const due = state.loans.flatMap(loan => loan.schedule).filter(item => item.due_date.startsWith(today.slice(0, 7)));
  const dueTotal = sum(due, 'amount_paise');
  const dueLeft = sum(due.filter(item => !item.paid_payment_id), 'amount_paise');
  const progress = dueTotal ? (dueTotal - dueLeft) / dueTotal : 0;
  const day = state.settings.due_day;
  const explanation = day === 5 ? t('dashWidgetDesc') :
    phrase(`ஒவ்வொரு மாதமும் ${day}-ஆம் தேதிக்குள் தவணையைச் செலுத்த வேண்டும்.`, `Monthly instalments are due by day ${day}.`);
  content.innerHTML = financialWarning() + `<div class="classic-summary">${cards}</div>
    <div class="classic-dashboard-grid">
      <section class="panel classic-recent"><div class="panel-head">
        <h2><span class="heading-icon">${icon('clock-rotate-left')}</span>${t(isStaff ? 'recentLoansTitle' : 'myLoans')}</h2>
        ${isAdmin ? navButton(t('btnNewLoan'), 'new-loan') : ''}
      </div>${recentTable}</section>
      <section class="classic-due">
        <div><div class="classic-due-top"><span>${dueBadge(day)}</span>${icon('calendar-day')}</div>
          <h2>${t('dashCollectionWidgetTitle')}</h2><p>${explanation}</p>
          <div class="classic-due-detail"><div><span>${t('dueThisMonth')}</span><strong>${money(dueLeft)}</strong></div>
            <meter min="0" max="1" value="${progress}" aria-label="${esc(t('thPaidSoFar'))}"></meter>
          </div>
        </div>
        ${navButton(t(isStaff ? 'goCollectionBtn' : 'myReceipts'), isStaff ? 'collections' : 'receipts', 'button', 'money-bill-wave')}
      </section>
    </div>`;
}

function renderCustomers() {
  const rows = state.customers.map(customer => `<tr>
    <td>CUST-${customer.id}</td><td><strong>${esc(customer.name)}</strong></td><td>${esc(customer.phone)}</td>
    <td>${esc(customer.address)}</td>${isAdmin ? `<td>${esc(customer.employee_name || '—')}</td>` : ''}
    <td>${button(t('edit'), 'edit-customer', customer.id)}${isAdmin ? button(phrase('மொபைல் மாற்று', 'Change mobile'), 'change-mobile', customer.id) + button(phrase('நீக்கு', 'Delete'), 'trash-record', customer.id, 'data-kind="customer"') : ''}</td>
  </tr>`).join('');
  const headers = ['thCustId', 'thName', 'thPhone', 'thAddress', ...(isAdmin ? ['employee'] : []), 'thActions'].map(t);
  const tools = `<div class="toolbar">${searchField(t('searchCustomers'), 'customer-search')}${button(t('btnAddCust'), 'new-customer', '', '', false)}</div>`;
  content.innerHTML = directory(t(isAdmin ? 'custTitle' : 'assignedCustomers'), t('custSubtitle'), table(headers, rows, t('noCustomers')), tools);
}

function customerForm(customer = {}) {
  const employees = [['', '—'], ...state.accounts.filter(account => account.role === 'employee' && account.active).map(account => [account.id, account.display_name])];
  const body = `<input type="hidden" name="id" value="${esc(customer.id || '')}">` +
    field(t('lblCustName'), 'name', customer.name, 'text', 'required maxlength="120"') +
    field(t('lblCustPhone'), 'phone', customer.phone, 'tel', `required maxlength="25" ${customer.id ? 'readonly' : ''}`) +
    `<label class="full">${t('lblCustAddress')}<textarea name="address" maxlength="500">${esc(customer.address)}</textarea></label>` +
    (isAdmin ? select(t('employee'), 'assigned_employee_id', employees, customer.assigned_employee_id || '') : '') +
    `<p class="full">${phrase('வாடிக்கையாளர் பதிவைச் சேமித்த பிறகு நிர்வாகி SF2027 உள்நுழைவு ஐடி மற்றும் கடவுச்சொல்லை உருவாக்குவார்.', 'Save the customer record first. Admin creates their SF2027 login ID and password in Account & access. Only Admin can reset passwords or re-enable disabled accounts.')}</p>`;
  openDialog(customer.id ? t('edit') : t('modalAddCustTitle'), form('customer', body, t('btnSave')));
}

function renderNewLoan() {
  if (!state.customers.length) {
    content.innerHTML = panel(t('newLoanHeader'), t('noCustomers'), navButton(t('navCustomers'), 'customers'));
    return;
  }
  const settings = state.settings;
  const initial = settings.minimum_paise + Math.ceil(Math.max(0, 10000000 - settings.minimum_paise) / settings.increment_paise) * settings.increment_paise;
  const fields = select(t('lblSelectCust'), 'customer_id', state.customers.map(customer => [customer.id, `${customer.name} · ${customer.phone}`])) +
    field(t('lblLoanAmount'), 'amount', decimal(initial), 'number', `min="${decimal(settings.minimum_paise)}" step="${decimal(settings.increment_paise)}" required`) +
    field(t('lblStartDate'), 'start_date', today, 'date', 'required') +
    field(phrase('கடன் காலம் (மாதங்கள்)', 'Loan term (months)'), 'tenure_months', settings.tenure_months, 'number', 'min="1" max="60" step="1" required') +
    `<p>${phrase('இந்தக் கடனுக்கு மட்டும் பொருந்தும். இயல்புநிலை விதிகள் மற்றும் ஏற்கனவே உள்ள கடன்கள் மாறாது.', 'Applies to this loan only. Default rules and existing loans stay unchanged.')}</p>`;
  const body = `<div class="new-loan-grid"><div>${fields}</div><div class="loan-breakdown" id="loan-breakdown"></div></div>
    <div class="loan-preview" id="loan-preview"></div>`;
  content.innerHTML = panel(t('newLoanHeader'), t('ruleTitle'), form('loan', body, t('btnCreateLoan'), 'loan-fields'));
  renderLoanPreview();
}

function renderLoanPreview() {
  const values = new FormData(content.querySelector('form[data-kind="loan"]'));
  const breakdown = document.getElementById('loan-breakdown');
  const schedule = document.getElementById('loan-preview');
  try {
    const loan = window.SaradhaAPI.previewLoan(values.get('amount'), values.get('start_date'), state.settings, values.get('tenure_months'));
    breakdown.innerHTML = `<h3>${t('calcSummaryTitle')}</h3>` +
      details(t('calcTotalLoan'), money(loan.principal_paise)) +
      details(phrase('முன்பணம் பிடித்தம்', 'Upfront deduction'), money(loan.deduction_paise)) +
      details(t('calcDisbursed'), money(loan.disbursed_paise)) +
      details(phrase('கடன் காலம் (மாதங்கள்)', 'Loan term (months)'), loan.tenure_months) +
      details(t('thEmi'), money(loan.schedule[0].amount_paise));
    schedule.innerHTML = `<h3>${phrase('தவணை அட்டவணை முன்னோட்டம்', 'EMI schedule preview')}</h3>` +
      table(['thEmiNum', 'thDueDate', 'thMonthlyDue'].map(t), loan.schedule.map(item => `<tr>
        <td>${item.installment_no}</td><td>${date(item.due_date)}</td><td>${money(item.amount_paise)}</td>
      </tr>`).join(''));
  } catch (error) {
    breakdown.textContent = error.message;
    schedule.replaceChildren();
  }
}

function portfolioTable(loans = state.loans) {
  const rows = loans.map(loan => `<tr><td><strong>${loanCode(loan.id)}</strong><small>${date(loan.start_date)}</small></td>
    <td>${esc(loan.customer_name)}</td><td>${money(loan.principal_paise)}</td><td>${loan.paid_count} / ${loan.installment_count}</td>
    <td>${money(loan.outstanding_paise)}</td><td>${loanStatus(loan)}</td><td>${button(t('viewSchedule'), 'loan-details', loan.id)}${isAdmin ? button(phrase('நீக்கு', 'Delete'), 'trash-record', loan.id, 'data-kind="loan"') : ''}</td></tr>`).join('');
  return table(['thLoanId', 'thCustomer', 'thLoanAmount', 'paid', 'pendingAmount', 'thStatus', ''].map(t), rows, t('noLoans'));
}

function renderLoans() {
  content.innerHTML = directory(t('portfolio'), '', portfolioTable(),
    `<div class="toolbar">${button('Export CSV', 'export-csv')}${navButton(t('btnNewLoan'), 'new-loan')}</div>`);
}

function scheduleTable(loan) {
  const rows = loan.schedule.map(item => {
    const paid = item.paid_payment_id;
    const overdue = item.due_date < today;
    const label = paid ? t('paid') : t(overdue ? 'overdue' : 'pending');
    const tone = paid ? '' : overdue ? 'overdue' : 'pending';
    let actions = paid ? printLink('receipt', paid, t('thPrint')) : '';
    if (!paid && isStaff) actions += button(t('recordPayment'), 'collect', item.id, `data-loan="${loan.id}"`);
    if (!paid && isAdmin) actions += button(t('edit'), 'edit-installment', item.id,
      `data-amount="${item.amount_paise}" data-date="${esc(item.due_date)}"`);
    return `<tr><td>${item.installment_no}</td><td>${date(item.due_date)}</td><td>${money(item.amount_paise)}</td>
      <td><span class="pill ${tone}">${label}</span></td><td>${actions}</td></tr>`;
  }).join('');
  return table(['thEmiNum', 'thDueDate', 'thMonthlyDue', 'thStatus', 'thAction'].map(t), rows);
}

function scheduleDetails(loan) {
  return `<div class="form-grid schedule-details">
    <div>${details(t('thCustomer'), loan.customer_name)}${details(t('thLoanAmount'), money(loan.principal_paise))}</div>
    <div>${details(t('thLoanId'), loanCode(loan.id))}${details(t('pendingAmount'), money(loan.outstanding_paise))}${details(phrase('கடன் காலம் (மாதங்கள்)', 'Loan term (months)'), loan.tenure_months)}</div>
  </div>`;
}

function schedulePrintTools(loan) {
  return printLink('schedule', loan.id) + (loan.status === 'COMPLETED'
    ? printLink('closure', loan.id, phrase('கடன் முடிவுச் சான்றிதழ்', 'Closure certificate')) : '');
}

function viewLoan(id) {
  const loan = byId(state.loans, id);
  openDialog(loanCode(loan.id), scheduleDetails(loan) + `<div class="schedule-tools">${schedulePrintTools(loan)}</div>` +
    scheduleTable(loan) + (isAdmin && loan.status === 'ACTIVE'
      ? `<div class="actions">${button(t('foreclosureTitle'), 'foreclose', loan.id)}</div>` : ''));
}

function loanPicker(id, loans, selected) {
  const options = loans.map(loan => [loan.id, `${loanCode(loan.id)} · ${loan.customer_name}`]);
  return `<select id="${id}" aria-label="${esc(t('chooseLoan'))}">${optionList(options, selected)}</select>`;
}

function renderEmi() {
  const loan = byId(state.loans, state.scheduleLoan) || state.loans[0];
  content.innerHTML = panel(`${state.settings.business_name} | ${t('emiChart')}`, t('emiSub'),
    loan ? `<div class="schedule-tools">${loanPicker('schedule-loan', state.loans, loan.id)}${schedulePrintTools(loan)}</div>` +
      scheduleDetails(loan) + scheduleTable(loan) : `<p>${t('noLoans')}</p>`);
}

function renderForeclosure() {
  const active = state.loans.filter(loan => loan.status === 'ACTIVE');
  const loan = byId(active, state.closingLoan) || active[0];
  content.innerHTML = panel(t('foreclosureTitle'), t('foreclosureSub'),
    loan ? `<div class="schedule-tools">${loanPicker('closing-loan', active, loan.id)}</div>` +
      scheduleDetails(loan) + button(t('foreclosureTitle'), 'foreclose', loan.id, '', false) :
      `<p>${t('noLoans')}</p>`);
}


function monthTitle(month) {
  return new Intl.DateTimeFormat(phrase('ta-IN', 'en-IN'), { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00Z`));
}

function collectionAction(item) {
  return button(t('recordPayment'), 'collect', item.id, `data-loan="${item.loan_id}"`, false);
}

function renderCollections() {
  const months = [...new Set([today.slice(0, 7), ...state.collections.map(item => item.due_date.slice(0, 7))])].sort();
  const options = [['all', t('allMonths')], ...months.map(month => [month, monthTitle(month)])];
  if (!options.some(([month]) => month === state.collectionMonth)) state.collectionMonth = today.slice(0, 7);
  const entries = state.collections.filter(item => state.collectionMonth === 'all' || item.due_date.startsWith(state.collectionMonth));
  const rows = entries.map(item => {
    const loan = byId(state.loans, item.loan_id);
    const amountPaid = sum(loan.schedule.filter(entry => entry.paid_payment_id), 'amount_paise');
    return `<tr><td><strong>${esc(item.customer_name)}</strong><small>${esc(item.customer_phone)}</small></td>
      <td>${loanCode(item.loan_id)}</td><td>${date(item.due_date)} ${item.due_date < today ? `<span class="pill overdue">${t('overdue')}</span>` : ''}</td>
      <td>${item.installment_no} / ${item.installment_count}</td><td>${money(item.amount_paise)}</td>
      <td>${money(amountPaid)}</td><td class="collection-action">${collectionAction(item)}</td></tr>`;
  }).join('');
  const heading = state.settings.due_day === 5 ? t('collTitle') : phrase('மாதாந்திர வசூல் பதிவு', 'Monthly collection entry');
  const columns = ['thCustName', 'thLoanId', 'thDueDate', 'thEmiNum', 'thMonthlyDue', 'thPaidSoFar', 'thAction'].map(t);
  const tools = `<div class="toolbar">${searchField(t('searchPayments'), 'collection-search')}
    <select id="collection-month" aria-label="${esc(t('month'))}">${optionList(options, state.collectionMonth)}</select></div>`;
  content.innerHTML = directory(heading, t('collSub'), table(columns, rows, t('noCollections')), tools);
}

function renderOverdue() {
  const rows = state.loans.map(loan => {
    const overdue = state.collections.filter(item => item.loan_id === loan.id && item.due_date < today);
    if (!overdue.length) return '';
    return `<tr><td><strong>${esc(loan.customer_name)}</strong></td><td>${loanCode(loan.id)}</td>
      <td>${date(overdue[0].due_date)}</td><td>${overdue.length}</td>
      <td><span class="pill overdue">${money(sum(overdue, 'amount_paise'))}</span></td>
      <td class="collection-action">${collectionAction(overdue[0])}</td></tr>`;
  }).join('');
  const subtitle = phrase('காலக்கெடுவிற்குள் செலுத்தப்படாத தவணைகள்', 'Unpaid instalments past their due date');
  content.innerHTML = directory(t('defaulterTitle'), subtitle,
    table(['thCustName', 'thLoanId', 'thDueDate', 'thPendingEmi', 'thPendingAmount', 'thAction'].map(t), rows, t('noOverdue')));
}

function paymentForm(loanId, installmentId, closing = false) {
  const loan = byId(state.loans, loanId);
  if (!loan) throw new Error('Sample loan unavailable.');
  const item = byId(loan.schedule, installmentId);
  const amount = closing ? loan.outstanding_paise : item.amount_paise;
  const info = `<div class="notice">
    <strong>${esc(loan.customer_name)} · ${loanCode(loan.id)} · ${money(amount)}</strong><br>
    ${closing ? t('foreclosureSub') : t('demoPaymentNote')}</div>`;
  const fields = `<input type="hidden" name="loan_id" value="${loan.id}">
    <input type="hidden" name="installment_id" value="${Number(installmentId || 0)}">` +
    field(t('lblPayDate'), 'payment_date', today, 'date', 'required') +
    select(t('paymentMode'), 'mode', [['Cash', 'Cash'], ['UPI', 'UPI'], ['Bank Transfer', 'Bank Transfer']]);
  openDialog(closing ? t('foreclosureTitle') : t('payModalTitle'), info +
    form(closing ? 'foreclosure' : 'payment', fields, closing ? phrase('மாதிரி கடனை முடி', 'Record balance & close loan') : t('saveDemoPayment')));
}

function renderReceipts() {
  const rows = state.payments.map(payment => {
    const voided = !!payment.voided_at;
    const status = voided ? phrase('ரத்து', 'Void') : t('paid');
    return `<tr><td><strong>${receiptCode(payment.id)}</strong></td><td>${date(payment.payment_date)}</td>
      <td>${esc(payment.customer_name)}</td><td>${loanCode(payment.loan_id)}</td><td>${payment.installment_nos.join(', ')}</td>
      <td>${money(payment.amount_paise)}</td><td>${esc(payment.mode)}</td><td><span class="pill ${voided ? 'void' : ''}">${status}</span></td>
      <td>${printLink('receipt', payment.id)}${isAdmin && !voided ? button(phrase('ரத்து செய்', 'Void'), 'void', payment.id) : ''}</td></tr>`;
  }).join('');
  const columns = ['thReceiptNo', 'thDate', 'thCustomer', 'thLoanId', 'thEmiNum', 'thPaidAmount', 'paymentMode', 'thStatus', 'thPrint'].map(t);
  content.innerHTML = directory(t(isStaff ? 'historyTitle' : 'myReceipts'), t('historySub'),
    table(columns, rows, t('noReceipts')), `<div class="toolbar">${searchField(t('searchPayments'), 'receipt-search')}</div>`);
}

const adminTabs = [
  ['overview', 'overview'], ['profile', 'profile'], ['rules', 'ruleTitle'],
  ['accounts', 'access'], ['data', 'backups'], ['trash', 'trash'], ['financial', 'financial'], ['activity', 'activity']
];

function renderAdmin() {
  const tabs = adminTabs.map(([section, title]) => `<button type="button" data-action="admin-tab"
    data-id="${section}" aria-pressed="${state.adminSection === section}">${title === 'trash' ? phrase('குப்பை', 'Trash') : title === 'financial' ? phrase('நிதிச் சரிபார்ப்பு', 'Financial checks') : t(title)}</button>`).join('');
  content.innerHTML = `<section class="classic-admin">
    <header><h2>${t('adminPanel')}</h2><p>${phrase('கடன் கணக்குகள், வணிக அமைப்புகள் மற்றும் அணுகல்.', 'Portfolio, business settings and access controls.')}</p></header>
    <div class="admin-tabs" aria-label="Admin sections">${tabs}</div><div id="admin-section"></div></section>`;
  const target = document.getElementById('admin-section');
  const views = {
    overview: renderAdminOverview, profile: renderSettings, rules: renderSettings,
    accounts: renderAccounts, data: renderData, trash: renderTrash, financial: renderFinancialChecks, activity: renderActivity
  };
  views[state.adminSection](target);
}

function renderAdminOverview(target) {
  const paid = sum(state.payments.filter(payment => !payment.voided_at), 'amount_paise');
  const metrics = [
    [t('totalCustomers'), state.customers.length], [t('activeLoans'), state.loans.filter(loan => loan.status === 'ACTIVE').length],
    [t('collectedAmount'), money(paid)], [t('pendingAmount'), money(sum(state.loans, 'outstanding_paise'))]
  ];
  target.innerHTML = financialWarning() + `<div class="cards">${metrics.map(([label, value]) => `<div class="metric"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>` +
    panel(t('portfolio'), '', portfolioTable(), `<div class="toolbar">${button('Export CSV', 'export-csv')}${navButton(t('btnNewLoan'), 'new-loan')}</div>`);
}

function renderAccounts(target) {
  const rows = state.accounts.map(account => {
    const signInName = account.role === 'user' ? account.username.toUpperCase() : account.username;
    const toggle = account.role !== 'admin' ? button(account.active ? 'Disable' : 'Enable', 'toggle-account', account.id,
      `data-active="${account.active ? 0 : 1}"`) : 'Owner account';
    return `<tr><td><strong>${esc(account.display_name)}</strong><small>${esc(signInName || '—')}</small></td>
      <td>${esc(window.SaradhaAPI.portalNames[account.role])}</td><td>${account.customer_id ? 'CUST-' + account.customer_id : '—'}</td>
      <td><span class="pill ${account.active ? '' : 'void'}">${account.active ? 'Active' : 'Disabled'}</span></td><td>${account.must_change_password ? '<small>Password change required</small>' : ''}${toggle}${['employee','user'].includes(account.role) && account.active ? button('Reset password','reset-employee-password',account.id) : ''}${account.role === 'employee' ? button(phrase('நீக்கு', 'Delete'), 'trash-record', account.id, 'data-kind="employee"') : ''}</td></tr>`;
  }).join('');
  target.innerHTML = panel(t('access'), phrase('வாடிக்கையாளர்கள் SF2027 உள்நுழைவு ஐடி மற்றும் கடவுச்சொல்லைப் பயன்படுத்துவார்கள்.', 'Customers use their SF2027 login ID and password. Admin creates logins and resets forgotten passwords.'),
    table([t('thName'), 'Role', t('thCustomer'), t('thStatus'), t('thAction')], rows), button('Create account', 'new-account', '', '', false));
}

function financialWarning() {
  return isAdmin && state['financial-checks'].length ? `<div class="warning">${state['financial-checks'].length} loan(s) need financial review. Hidden balances or schedule differences must be resolved before further collection. ${button('Review financial checks','review-financial')}</div>` : '';
}
function renderFinancialChecks(target) {
  const rows = state['financial-checks'].map(loan => {
    const issues = [loan.schedule_paise !== loan.principal_paise ? 'Schedule does not match principal' : '', (loan.loan_deleted_at || loan.customer_deleted_at) && loan.outstanding_paise > 0 ? 'Outstanding balance hidden by an earlier deletion' : '', loan.phone_released_at ? 'Old contact details were already removed; verify records separately' : ''].filter(Boolean);
    return `<tr><td>${esc(loanCode(loan.id))}</td><td>${esc(loan.customer_name)}</td><td>${money(loan.principal_paise)}</td><td>${money(loan.schedule_paise)}</td><td>${money(loan.outstanding_paise)}</td><td>${esc(issues.join('. '))}</td><td>${!loan.loan_deleted_at && !loan.customer_deleted_at ? button('Review schedule','loan-details',loan.id) : button('Review Trash','review-trash')}</td></tr>`;
  }).join('');
  target.innerHTML = panel('Financial checks','These checks include older hidden records. No balances or contact details are silently recreated.', table(['Loan','Customer','Principal','Schedule total','Unpaid','Issue','Action'],rows,'No financial exceptions found.'));
}

function mobileChangeForm(id) {
  openDialog('Approve customer mobile change',form('mobile-change-request',`<input type="hidden" name="id" value="${Number(id)}">` +
    field('New mobile number','phone','','tel','required maxlength="25"') +
    `<label class="full">Reason<textarea name="reason" minlength="5" maxlength="300" required></textarea></label><label class="full"><input type="checkbox" name="identity_confirmed" value="1" required> I checked the existing customer's identity and approve this mobile change.</label><p>The current mobile and login remain unchanged until the new number is verified.</p>`, 'Send verification OTP'));
}
function mobileVerificationForm(result) {
  if (result.verification_complete) {
    openDialog('Complete verified mobile change',form('mobile-change-verify',`<input type="hidden" name="request_id" value="${esc(result.request_id)}"><input type="hidden" name="code" value="000000"><p>This number has already been verified. Complete the pending update without requesting another OTP.</p>`,'Complete update'));
    return;
  }
  openDialog('Verify new customer mobile',`${result.code ? `<div class="warning">Local development verification OTP: <strong>${esc(result.code)}</strong></div>` : '<p>Enter the OTP received on the new mobile number.</p>'}` +
    form('mobile-change-verify',`<input type="hidden" name="request_id" value="${esc(result.request_id)}">` + field('Verification OTP','code','','text','required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"') + '<p>Valid for five minutes, with at most five attempts. Completing verification revokes the previous customer sessions.</p>','Verify and change mobile'));
}

function renderTrash(target) {
  const timestamp = value => new Date(value).toLocaleString(workspace.language() === 'ta' ? 'ta-IN' : 'en-IN', { timeZone: 'Asia/Kolkata' });
  const rows = state.trash.map(record => {
    const code = record.kind === 'loan' ? loanCode(record.id) : `${record.kind === 'customer' ? 'CUST' : 'STAFF'}-${record.id}`;
    const type = record.kind === 'customer' ? phrase('வாடிக்கையாளர்', 'Customer') : record.kind === 'loan' ? phrase('கடன்', 'Loan') : phrase('பணியாளர்', 'Employee');
    const status = record.can_restore ? button(phrase('மீட்டெடு', 'Restore'), 'restore-record', record.id, `data-kind="${record.kind}"`) :
      esc(record.parent_deleted ? phrase('முதலில் வாடிக்கையாளரை மீட்டெடுக்கவும்.', 'Restore the customer first; the loan deadline still applies.') : phrase('மீட்பு காலம் முடிந்தது.', 'Restore period ended'));
    const cleanup = record.kind !== 'customer' ? '—' : ({released: 'Number released; contact details removed', balance_blocked: 'Loan balance or schedule needs review in Financial checks; number reserved', pending: 'Login-provider cleanup pending; number reserved', due: 'Cleanup due; number reserved', restorable: 'Reserved during 30-day restore window'}[record.cleanup_status] || '—');
    return `<tr><td>${esc(type)}</td><td><strong>${esc(code)}</strong><small>${esc(record.label)}</small></td><td>${esc(timestamp(record.deleted_at))}</td><td>${esc(timestamp(record.restore_until))}</td><td>${esc(record.deleted_by_name || '—')}</td><td>${esc(cleanup)}</td><td>${status}</td></tr>`;
  }).join('');
  target.innerHTML = panel(phrase('குப்பை', 'Trash'), phrase('நீக்கிய நாளிலிருந்து 30 நாட்களுக்குள் நிர்வாகி மட்டும் மீட்டெடுக்கலாம். நிதி வரலாறு பாதுகாக்கப்படும்.', 'Admin can restore records for 30 days. After cleanup, expired customer contact details are removed and the number is released; financial history stays linked to the old customer ID.'),
    table(['Type', 'Record', 'Deleted (IST)', 'Restore before (IST)', 'Deleted by', 'Phone / login cleanup', 'Action'], rows, phrase('நீக்கப்பட்ட பதிவுகள் இல்லை.', 'Trash is empty.')) + `<p>Provider identity cleanup jobs pending: ${Number(state['auth-cleanup'].pending)}.</p>`, button('Run customer cleanup', 'run-retention', '', '', false));
}

function employeePasswordResetForm(id) {
  openDialog('Reset account password',form('account-password-reset',`<input type="hidden" name="id" value="${Number(id)}">` +
    field('Temporary password','temporary_password','','password','required minlength="12" maxlength="128" autocomplete="new-password"') +
    field('Confirm temporary password','confirm_password','','password','required minlength="12" maxlength="128" autocomplete="new-password"') +
    '<label class="full">Reason<textarea name="reason" minlength="5" maxlength="300" required></textarea></label><label class="full"><input type="checkbox" name="identity_confirmed" value="1" required> I verified this account holder’s identity.</label><p>Share the temporary password privately with the account holder. It expires in 30 minutes. Existing sessions will be revoked, and the account holder must choose a different password before accessing records.</p>','Reset password'));
}

function newAccountForm() {
  const linked = new Set(state.accounts.filter(account => account.customer_password_ready || !account.active).map(account => account.customer_id));
  const customers = [['', 'Choose a customer'], ...state.customers.filter(customer => !linked.has(customer.id)).map(customer => [customer.id, customer.name])];
  const fields = select('Account type', 'role', [['employee', 'Employee'], ['user', 'Customer']]) +
    field('Display name', 'display_name', '', 'text', 'required maxlength="100"') +
    field('Username', 'username', '', 'text', 'required minlength="3" maxlength="100" autocomplete="off"') +
    field('Staff email', 'email', '', 'email', service.config.authMode === 'supabase' ? 'required' : '') +
    field('Initial password', 'password', '', 'password', 'required minlength="12" maxlength="128" autocomplete="new-password"') +
    field('Confirm customer password', 'confirm_password', '', 'password', 'minlength="12" maxlength="128" autocomplete="new-password"') +
    select('Customer record (customer accounts only)', 'customer_id', customers);
  openDialog('Create account', form('account', fields, 'Create account'));
  updateAccountFields(document.querySelector('form[data-kind=account]'));
}

function settingsValues() {
  const settings = state.settings;
  return {
    business_name: settings.business_name, branch: settings.branch, phone: settings.phone, address: settings.address,
    receipt_footer: settings.receipt_footer, deduction_percent: decimal(settings.deduction_bps),
    tenure_months: settings.tenure_months, due_day: settings.due_day,
    minimum_amount: decimal(settings.minimum_paise), increment_amount: decimal(settings.increment_paise)
  };
}

function renderSettings(target) {
  const settings = settingsValues();
  const profile = state.adminSection === 'profile';
  const fields = profile
    ? field('Business name', 'business_name', settings.business_name, 'text', 'required maxlength="120"') +
      field('Branch / town', 'branch', settings.branch, 'text', 'maxlength="80"') +
      field('Contact phone', 'phone', settings.phone, 'tel', 'maxlength="25"') +
      field('Receipt footer', 'receipt_footer', settings.receipt_footer, 'text', 'maxlength="200"') +
      `<label class="full">Business address<textarea name="address" maxlength="500">${esc(settings.address)}</textarea></label>`
    : field('Upfront deduction (%)', 'deduction_percent', settings.deduction_percent, 'number', 'required min="0" max="99.99" step="0.01"') +
      field('Number of instalments', 'tenure_months', settings.tenure_months, 'number', 'required min="1" max="60" step="1"') +
      field('Monthly due day', 'due_day', settings.due_day, 'number', 'required min="1" max="28" step="1"') +
      field('Minimum loan amount (₹)', 'minimum_amount', settings.minimum_amount, 'number', 'required min="1" step="0.01"') +
      field('Loan amount increment (₹)', 'increment_amount', settings.increment_amount, 'number', 'required min="0.01" step="0.01"');
  const title = t(profile ? 'profile' : 'ruleTitle');
  const formPanel = panel(title, profile ? 'Shown on printed documents.' : 'These rules apply to new loan accounts.',
    form('settings', fields, profile ? 'Save business profile' : 'Save loan rules'));
  const preview = profile
    ? `<div class="panel admin-print-preview"><h2>Print header preview</h2><img src="${'/assets/logo.jpg'}" alt="">
      <strong>${esc(settings.business_name)}</strong><p>${esc(settings.branch)}</p></div>`
    : '<div class="preview-panel"><h2>₹1,00,000 principal</h2><div id="rule-preview"></div></div>';
  target.innerHTML = `<div class="columns">${formPanel}${preview}</div>`;
  if (!profile) renderRulePreview();
}

function renderRulePreview() {
  const output = document.getElementById('rule-preview');
  if (!output) return;
  const inputs = new FormData(content.querySelector('form[data-kind="settings"]'));
  const fee = Number(inputs.get('deduction_percent'));
  const months = Number(inputs.get('tenure_months'));
  if (fee < 0 || fee >= 100 || !Number.isInteger(months) || months < 1 || months > 60) {
    output.textContent = 'Enter valid loan rules for a preview.';
    return;
  }
  const loan = window.SaradhaAPI.previewLoan('100000.00', today, {
    ...state.settings, deduction_bps: Math.round(fee * 100), tenure_months: months
  });
  output.innerHTML = `<p>Net payout</p><strong>${money(loan.disbursed_paise)}</strong>` +
    details('Upfront deduction', money(loan.deduction_paise)) +
    details('Regular monthly instalment', money(loan.schedule[0].amount_paise)) +
    details('Final instalment', money(loan.schedule.at(-1).amount_paise));
}

function renderData(target = content) {
  const exportPanel = panel('Financial backup', 'Download customers, loans, schedules and receipts as JSON.',
    '<p>Keep a full PostgreSQL backup for recovery of accounts, activity and financial records.</p>', button('Download financial JSON', 'export-backup', '', '', false));
  const importPanel = panel('Import financial backup', 'Import a Saradha financial JSON or client-prototype export into an empty financial workspace.',
    form('import', '<label>Backup file<input type="file" name="backup_file" accept=".json,application/json" required></label><p>Accounts and employee assignments are configured separately after import.</p>', 'Import backup'));
  target.innerHTML = exportPanel + importPanel;
}

function renderActivity(target) {
  const entries = (state.activity || []).map(entry => `<div class="activity-entry">
    <b>${esc(entry.action)}</b><p>${esc(entry.detail)}</p><time>${esc(entry.created_at)} · ${esc(entry.display_name)}</time></div>`).join('');
  target.innerHTML = panel(t('activity'), 'The latest changes to records.', entries || `<p>${t('noRecords')}</p>`);
}

function renderAccount() {
  let body = (state.user.must_change_password ? '<div class="warning">Admin reset your password. Enter the temporary password below and choose a different new password to continue. The temporary password expires after 30 minutes.</div>' : '') + details(t('thName'), state.user.display_name) + details('Portal', service.portalNames[space]);
  body += form('password',
    field('Current password', 'current_password', '', 'password', 'required autocomplete="current-password"') +
    field('New password', 'new_password', '', 'password', 'required minlength="12" maxlength="128" autocomplete="new-password"') +
    field('Confirm new password', 'confirm_password', '', 'password', 'required minlength="12" maxlength="128" autocomplete="new-password"'), 'Change password and sign out');

  content.innerHTML = panel(t('myAccount'), '', body);
}

function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCsv() {
  const rows = [['Loan', 'Customer', 'Principal INR', 'Net payout INR', 'Outstanding INR', 'Paid instalments', 'Total instalments', 'Status'],
    ...state.loans.map(loan => [loanCode(loan.id), loan.customer_name, decimal(loan.principal_paise), decimal(loan.disbursed_paise),
      decimal(loan.outstanding_paise), loan.paid_count, loan.installment_count, loan.status])];
  const cell = value => {
    let text = String(value ?? '');
    if (/^\s*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  download('\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n'), `Saradha_Finance_Loans_${today}.csv`, 'text/csv;charset=utf-8');
}

function setMenu(open) {
  document.body.classList.toggle('menu-open', open);
  document.getElementById('menu-toggle').setAttribute('aria-expanded', String(open));
}

async function action(buttonElement) {
  const { action: kind, id, loan, amount, date: dueDate, active } = buttonElement.dataset;
  switch (kind) {
    case 'change-mobile': mobileChangeForm(id); break;
    case 'review-financial': state.adminSection='financial'; navigate('admin'); break;
    case 'review-trash': state.adminSection='trash'; navigate('admin'); break;
    case 'run-retention': {
      if (!window.confirm(phrase('30 நாட்களுக்கு முன் நீக்கப்பட்ட வாடிக்கையாளர்களின் தொடர்பு விவரங்கள் மற்றும் உள்நுழைவை நிரந்தரமாக நீக்க வேண்டுமா? நிதிப் பதிவுகள் பாதுகாக்கப்படும்.', 'Permanently remove contact details and retire logins for customers deleted at least 30 days ago? Financial records remain. Removed contact details cannot be restored.'))) return;
      const result = await api('retention', 'POST', {});
      await refresh(); navigate(state.page);
      toast(`${result.retired} customer(s) retired. ${result.pending} awaiting login-provider cleanup.`);
      break;
    }
    case 'trash-record': {
      const recordKind = buttonElement.dataset.kind;
      const message = recordKind === 'customer'
        ? phrase('இந்த வாடிக்கையாளரையும் தொடர்புடைய கடன் மற்றும் ரசீதுகளையும் மறைக்க வேண்டுமா? 30 நாட்களுக்குள் மீட்டெடுக்கலாம்.', 'Move this customer to Trash? Their loans and receipts will be hidden and their login blocked. Admin can restore within 30 days; expired contact details and logins are then removed by cleanup.')
        : recordKind === 'employee'
          ? phrase('பணியாளர் அணுகலை நீக்க வேண்டுமா? 30 நாட்களுக்குள் மீட்டெடுக்கலாம்.', 'Move this employee to Trash and revoke their access? Their collection history is retained. Admin can restore within 30 days.')
          : phrase('கடன் மற்றும் அதன் ரசீதுகளை மறைக்க வேண்டுமா? 30 நாட்களுக்குள் மீட்டெடுக்கலாம்.', 'Move this loan to Trash? Its schedule and receipts will be hidden. Admin can restore within 30 days.');
      if (!window.confirm(message)) return;
      await api('trash', 'POST', { kind: recordKind, id });
      if (dialog.open) dialog.close();
      await refresh(); navigate(state.page);
      toast(phrase('குப்பைக்கு நகர்த்தப்பட்டது.', 'Moved to Trash.'));
      break;
    }
    case 'restore-record':
      await api('restore', 'POST', { kind: buttonElement.dataset.kind, id });
      await refresh(); navigate(state.page);
      toast(phrase('பதிவு மீட்டெடுக்கப்பட்டது.', 'Record restored. Sign in again to resume restored account access.'));
      break;
    case 'new-customer': customerForm(); break;
    case 'edit-customer': customerForm(byId(state.customers, id)); break;
    case 'loan-details': viewLoan(id); break;
    case 'collect': paymentForm(loan, id); break;
    case 'foreclose': paymentForm(id, 0, true); break;
    case 'void': openDialog('Void payment receipt', '<div class="warning">Voiding reopens the instalments on this receipt.</div>' +
      form('void', `<input type="hidden" name="id" value="${Number(id)}"><label class="full">Reason<textarea name="reason" maxlength="300" required></textarea></label>`, 'Void receipt'));
      break;
    case 'edit-installment': openDialog(t('edit'), form('installment', `<input type="hidden" name="id" value="${Number(id)}">` +
      field(t('thDueDate'), 'due_date', dueDate, 'date', 'required') +
      field(t('thMonthlyDue'), 'amount', decimal(amount), 'number', 'min="0.01" step="0.01" required') + `<p>Amount changes are balanced against the last other unpaid EMI. Paid receipts and the total principal remain unchanged.</p><label class="full">Reason for amount change<textarea name="reason" maxlength="300"></textarea></label>`, 'Update instalment'));
      break;
    case 'admin-tab':
      state.adminSection = id;
      renderAdmin();
      content.querySelector('[aria-pressed="true"]').focus();
      break;
    case 'reset-employee-password': employeePasswordResetForm(id); break;
    case 'new-account': newAccountForm(); break;
    case 'toggle-account':
      await api('account-update', 'POST', { id, active: Number(active) });
      await refresh();
      navigate(state.page);
      toast('Account access updated.');
      break;
    case 'export-csv': exportCsv(); break;
    case 'export-backup': download(JSON.stringify(await api('backup'), null, 2), `Saradha_Finance_${today}.json`, 'application/json'); break;

  }
}

document.getElementById('menu-toggle').addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
document.getElementById('close-menu').addEventListener('click', () => setMenu(false));
document.getElementById('dialog-close').addEventListener('click', () => dialog.close());
document.getElementById('sign-out').addEventListener('click', async () => {
  try { await service.signOut(space); window.location.replace(service.signInPath(space)); }
  catch (error) { toast(error.message); }
});
document.getElementById('demo-portal').addEventListener('change', event => {
  const next = event.target.value;
  if (Object.hasOwn(service.portalNames, next)) window.location.assign(service.portalPath(next));
});
document.getElementById('language-toggle').addEventListener('click', () => {
  workspace.setLanguage(workspace.language() === 'ta' ? 'en' : 'ta');
  if (state.settings.business_name) {
    workspace.setRules(state.settings);
    navigate(state.page);
  }
});
document.addEventListener('click', async event => {
  const nav = event.target.closest('[data-page]');
  const command = event.target.closest('[data-action]');
  if ((nav || command) && !checkPortalSession()) return;
  try {
    if (nav && state.settings.business_name) navigate(nav.dataset.page);
    else if (command) { command.disabled = true; try { await action(command); } finally { command.disabled = false; } }
  } catch (error) { toast(error.message); }
});

document.addEventListener('submit', async event => {
  const target = event.target;
  const kind = target.dataset.kind;
  if (!kind) return;
  event.preventDefault();
  if (!checkPortalSession()) return;
  const submit = target.querySelector('button[type=submit]');
  const error = target.querySelector('[data-form-error]');
  submit.disabled = true;
  error.textContent = '';
  try {
    const values = Object.fromEntries(new FormData(target));
    if (kind === 'import') {
      if (!values.backup_file?.size) throw new Error('Choose a financial JSON backup.');
      values.backup = JSON.parse(await values.backup_file.text());
      delete values.backup_file;
      if (!window.confirm('Import this backup into the empty financial workspace?')) return;
    }
    const saved = await api(kind, 'POST', kind === 'settings' ? { ...settingsValues(), ...values } : values);
    if (kind === 'mobile-change-request') { mobileVerificationForm(saved); return; }
    if (kind === 'password') { window.location.replace(service.signInPath(space)); return; }
    if (dialog.open) dialog.close();
    await refresh();
    navigate(kind === 'loan' ? 'overview' : state.page);
    toast(['employee-password-reset','account-password-reset'].includes(kind) ? 'Temporary password set for 30 minutes. Share it privately; the account holder must change it before accessing records.' : kind === 'mobile-change-verify' && saved.cleanup_pending ? 'Mobile changed. Previous provider identity cleanup is pending; check Trash and provider settings.' : phrase('மாற்றங்கள் சேமிக்கப்பட்டன.', 'Changes saved.'));
  } catch (failure) {
    error.textContent = failure.message;
  } finally {
    submit.disabled = false;
  }
});
document.addEventListener('input', event => {
  const target = event.target;
  if (target.closest('form[data-kind="loan"]')) renderLoanPreview();
  if (target.closest('form[data-kind="settings"]')) renderRulePreview();
  if (target.matches('[data-table-filter]')) {
    const query = target.value.toLowerCase().trim();
    content.querySelectorAll('tbody tr').forEach(row => { row.hidden = !row.textContent.toLowerCase().includes(query); });
  }
});
document.addEventListener('change', event => {
  const target = event.target;
  if (['role','customer_id'].includes(target.name) && target.closest('form[data-kind=account]')) updateAccountFields(target.closest('form'));
  if (target.id === 'collection-month') { state.collectionMonth = target.value; renderCollections(); }
  if (target.id === 'schedule-loan') { state.scheduleLoan = target.value; renderEmi(); }
  if (target.id === 'closing-loan') { state.closingLoan = target.value; renderForeclosure(); }
});

function checkPortalSession() {
  const account = service.signedInAccount(space);
  if (!account) {
    if (dialog.open) dialog.close();
    content.replaceChildren();
    window.location.replace(service.signInPath(space, requestedView));
  }
  return account;
}

async function openWorkspace() {
  if (!checkPortalSession()) return;
  try {
    const account = service.signedInAccount(space);
    if (account.must_change_password) {
      state.user = account;
      document.getElementById('workspace-account').textContent = account.display_name;
      navigate('password');
      return;
    }
    await refresh();
    navigate(requestedView || 'overview');
  } catch (error) {
    content.innerHTML = `<div class="panel error">${esc(error.message)}</div>`;
  }
}
window.addEventListener('pageshow', event => { if (event.persisted) openWorkspace(); });
window.addEventListener('storage', () => {
  const account = checkPortalSession();
  if (account && state.user && account.id !== state.user.id) {
    if (dialog.open) dialog.close();
    openWorkspace();
  }
});
openWorkspace();
function updateAccountFields(form) {
  const customer = form.elements.role.value === 'user';
  for (const name of ['email', 'username', 'display_name']) {
    const input = form.elements[name];
    input.disabled = customer;
    input.closest('label').hidden = customer;
    input.required = !customer && (name !== 'email' || service.config.authMode === 'supabase');
  }
  form.elements.password.required = true;
  form.elements.confirm_password.closest('label').hidden = !customer;
  form.elements.confirm_password.disabled = !customer;
  form.elements.confirm_password.required = customer;
  form.elements.customer_id.disabled = !customer;
  form.elements.customer_id.required = customer;
  let hint = form.querySelector('[data-customer-login-hint]');
  if (!hint) {
    hint = document.createElement('p'); hint.dataset.customerLoginHint = ''; hint.className='full'; form.append(hint);
  }
  hint.hidden = !customer;
  hint.textContent = form.elements.customer_id.value ? `Login ID: SF2027${form.elements.customer_id.value}. Share it and the password privately with the customer.` : 'Choose a customer to generate their SF2027 login ID.';
}
