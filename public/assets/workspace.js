(() => {
  'use strict';

  const copy = window.SaradhaWorkspaceCopy;
  const supplemental = {
    adminPanel: ['நிர்வாகப் பலகம்', 'Admin panel'],
    assignedCustomers: ['ஒதுக்கப்பட்ட வாடிக்கையாளர்கள்', 'Assigned customers'],
    myLoans: ['எனது கடன்கள்', 'My loans'],
    myReceipts: ['எனது ரசீதுகள்', 'My receipts'],
    myAccount: ['எனது கணக்கு', 'My account'],
    totalLoans: ['மொத்த கடன்கள்', 'Total loans'],
    totalPaid: ['செலுத்திய தொகை', 'Total paid'],
    sampleData: ['உள்ளூர் பதிப்பு', 'Local development'],
    demoGuide: ['உதவி', 'Help'],
    signOut: ['வெளியேறு', 'Sign out'],
    noRecords: ['பதிவுகள் எதுவும் இல்லை', 'No records found'],
    edit: ['திருத்து', 'Edit'],
    paid: ['செலுத்தியது', 'Paid'],
    pending: ['நிலுவை', 'Pending'],
    active: ['செயலில்', 'Active'],
    completed: ['முடிந்தது', 'Completed'],
    overdue: ['காலக்கெடு கடந்தது', 'Overdue'],
    recordPayment: ['வசூலைப் பதிவு செய்', 'Record payment'],
    printPdf: ['அச்சிடு / PDF', 'Print / PDF'],
    viewSchedule: ['தவணை அட்டவணை', 'View schedule'],
    searchCustomers: ['பெயர் / மொபைல் எண் தேட...', 'Search name or phone…'],
    searchPayments: ['வாடிக்கையாளர் / கடன் தேட...', 'Search customer or loan…'],
    allMonths: ['அனைத்து மாதங்கள்', 'All months'],
    month: ['மாதம்', 'Month'],
    employee: ['பணியாளர்', 'Employee'],
    paymentMode: ['செலுத்தும் முறை', 'Payment mode'],
    saveDemoPayment: ['வசூலை உறுதிசெய்', 'Confirm received payment'],
    demoPaymentNote: ['இந்த மாதிரி கடனில் வசூலும் ரசீதும் பதிவு செய்யப்படும்.', 'Record a payment already received and create its receipt.'],
    chooseLoan: ['கடன் கணக்கைத் தேர்ந்தெடுக்கவும்', 'Select a loan account'],
    navForeclosure: ['Foreclosure', 'Foreclosure'],
    foreclosureTitle: ['Foreclosure / கடன் முடித்தல்', 'Foreclosure'],
    foreclosureSub: ['மீதமுள்ள தவணைத் தொகையைச் செலுத்தி கடனை முடிக்கவும்.', 'Collect the remaining instalments to close the loan.'],
    emiSub: ['வாடிக்கையாளர் / கடனைத் தேர்ந்தெடுத்து தவணை விவரங்களைப் பார்க்கவும்.', 'Select a loan to view its repayment schedule.'],
    profile: ['வணிக விவரம்', 'Business profile'],
    access: ['கணக்கு மற்றும் அணுகல்', 'Account & access'],
    backups: ['தரவு மற்றும் காப்புப்பிரதி', 'Data & backups'],
    activity: ['செயல்பாடுகள்', 'Activity'],
    overview: ['மேலோட்டம்', 'Overview'],
    portfolio: ['கடன் கணக்குகள்', 'Loan portfolio'],
    noCollections: ['நிலுவை வசூல் எதுவும் இல்லை', 'No pending collections'],
    noReceipts: ['ரசீதுகள் எதுவும் இல்லை', 'No receipts yet'],
    noOverdue: ['காலக்கெடு கடந்த தவணைகள் இல்லை', 'No overdue instalments'],
    noCustomers: ['வாடிக்கையாளர்கள் எவரும் இல்லை', 'No customers yet'],
    noLoans: ['கடன் கணக்குகள் எதுவும் இல்லை', 'No loans yet'],
    emiChart: ['EMI Chart', 'EMI Chart']
  };
  const navigation = {
    admin: [
      ['admin', 'adminPanel', 'shield-halved'],
      ['overview', 'navDashboard', 'chart-pie'],
      ['customers', 'navCustomers', 'users'],
      ['new-loan', 'navNewLoan', 'file-circle-plus'],
      ['collections', 'navCollections', 'calendar-check'],
      ['overdue', 'navDefaulters', 'triangle-exclamation'],
      ['receipts', 'navHistory', 'receipt'],
      ['emi', 'emiChart', 'chart-column'],
      ['foreclosure', 'navForeclosure', 'file-circle-check'],
      ['data', 'navBackup', 'database'],
      ['password', 'myAccount', 'user']
    ],
    employee: [
      ['overview', 'navDashboard', 'chart-pie'],
      ['customers', 'assignedCustomers', 'users'],
      ['collections', 'navCollections', 'calendar-check'],
      ['overdue', 'navDefaulters', 'triangle-exclamation'],
      ['receipts', 'navHistory', 'receipt'],
      ['emi', 'emiChart', 'chart-column'],
      ['password', 'myAccount', 'user']
    ],
    user: [
      ['overview', 'navDashboard', 'chart-pie'],
      ['emi', 'myLoans', 'chart-column'],
      ['receipts', 'myReceipts', 'receipt'],
      ['password', 'myAccount', 'user']
    ]
  };
  const space = document.body.dataset.space;
  const portalNames = window.SaradhaAPI.portalNames;
  const icon = name => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
  let language = 'ta';
  try {
    if (localStorage.getItem('saradha-demo-language') === 'en') language = 'en';
  } catch { /* The demo can still switch languages for the current page. */ }

  function text(key) {
    return supplemental[key]?.[language === 'ta' ? 0 : 1] ?? copy[language][key] ?? key;
  }

  function setLanguage(next) {
    language = next;
    document.documentElement.lang = next;
    document.querySelectorAll('[data-copy]').forEach(element => {
      element.textContent = text(element.dataset.copy);
    });
    document.getElementById('language-label').textContent = next === 'ta' ? 'English' : 'தமிழ்';
    document.getElementById('sign-out').setAttribute('aria-label', text('signOut'));
    try { localStorage.setItem('saradha-demo-language', next); } catch { /* Optional preference. */ }
  }

  function setRules(rules) {
    const fee = rules.deduction_bps / 100;
    const messages = language === 'ta'
      ? [`${fee}% முன்பணம் பிடித்தம்`, `${rules.tenure_months} மாத EMI தவணைகள்`, `ஒவ்வொரு மாதமும் ${rules.due_day}-ம் தேதி கெடு`]
      : [`${fee}% Upfront Deduction Fee`, `${rules.tenure_months} Monthly EMIs`, `Due Date: Day ${rules.due_day} of Each Month`];
    messages.forEach((message, index) => {
      document.getElementById(`rule-${index}`).textContent = message;
    });
  }

  const options = Object.entries(portalNames).map(([role, name]) =>
    `<option value="${role}" ${role === space ? 'selected' : ''}>${name} portal</option>`).join('');
  const nav = navigation[space].map(([page, label, glyph]) =>
    `<button type="button" data-page="${page}">${icon(glyph)}<span data-copy="${label}"></span></button>`).join('');
  document.body.insertAdjacentHTML('afterbegin', `
    <header class="classic-titlebar">
      <div class="classic-title">
        <button id="menu-toggle" type="button" aria-label="Toggle navigation" aria-controls="sidebar" aria-expanded="false">☰</button>
        <a href="/" aria-label="Saradha Finance portal selection"><img src="${'/assets/logo.jpg'}" alt=""></a>
        <b id="header-business">SARADHA FINANCE – PARAMAKUDI</b>
        <span class="classic-version" data-copy="sampleData"></span>
      </div>
      <div class="classic-controls">
        <span class="classic-account" id="workspace-account"></span>
        <select id="demo-portal" aria-label="Switch portal">${options}</select>
        <a class="classic-guide" href="/help.html" data-copy="demoGuide"></a>
        <button id="language-toggle" type="button">${icon('language')}<span id="language-label"></span></button>
        <button id="sign-out" type="button">${icon('right-from-bracket')}<span data-copy="signOut"></span></button>
        <time id="system-clock"></time>
      </div>
    </header>
    <div class="classic-window">
      <aside id="sidebar" aria-label="Portal navigation">
        <div>
          <div class="classic-sidebar-logo">
            <a href="/${space}/" aria-label="Portal dashboard"><img src="${'/assets/logo.jpg'}" alt="Saradha Finance logo"></a>
          </div>
          <nav aria-label="Sections">${nav}</nav>
        </div>
        <div class="classic-rules">
          <div><strong data-copy="ruleTitle"></strong>${icon('calculator')}</div>
          <ul><li id="rule-0"></li><li id="rule-1"></li><li id="rule-2"></li></ul>
        </div>
      </aside>
      <button type="button" id="close-menu" aria-label="Close navigation" tabindex="-1"></button>
      <main id="workspace-main">
        <h1 id="page-title" class="sr-only"></h1>
        <div id="page-content"><div class="panel empty">Loading records…</div></div>
      </main>
    </div>
    <dialog id="app-dialog" aria-labelledby="dialog-title">
      <div class="dialog-head"><h2 id="dialog-title"></h2><button type="button" id="dialog-close" aria-label="Close dialog">×</button></div>
      <div id="dialog-content"></div>
    </dialog>
    <div id="toast" class="toast" role="status" hidden></div>`);

  const clock = document.getElementById('system-clock');
  const formatClock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  function showClock() { clock.textContent = formatClock.format(new Date()).toUpperCase(); }
  showClock();
  setInterval(showClock, 1000);
  setLanguage(language);
  if (window.SaradhaAPI.config.authMode !== 'local') document.querySelector('.classic-version').hidden = true;
  window.SaradhaWorkspace = Object.freeze({ space, text, icon, setRules, setLanguage, language: () => language });
})();
