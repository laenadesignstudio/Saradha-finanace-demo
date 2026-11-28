(() => {
  'use strict';

  const service = window.SaradhaAPI;
  const role = document.body.dataset.space;
  const view = new URLSearchParams(window.location.search).get('view') || '';
  const roles = {
    admin: {
      name: 'Admin',
      heading: ['நிர்வாகி உள்நுழைவு', 'Admin sign-in'],
      description: ['கடன்கள், வாடிக்கையாளர்கள் மற்றும் அணுகலை நிர்வகிக்கவும்.', 'Manage loans, customers and account access.'],
      icon: 'shield-halved'
    },
    employee: {
      name: 'Employee',
      heading: ['பணியாளர் உள்நுழைவு', 'Employee sign-in'],
      description: ['ஒதுக்கப்பட்ட வாடிக்கையாளர்களைப் பார்த்து வசூலைப் பதிவு செய்யவும்.', 'View assigned customers and record collections.'],
      icon: 'user-tie'
    },
    user: {
      name: 'Customer',
      heading: ['வாடிக்கையாளர் உள்நுழைவு', 'Customer sign-in'],
      description: ['உங்கள் கடன் அட்டவணை மற்றும் ரசீதுகளைப் பார்க்கவும்.', 'View your repayment schedule and payment receipts.'],
      icon: 'user'
    }
  };
  const copy = {
    choose: ['உங்கள் தளத்தைத் தேர்ந்தெடுக்கவும்', 'Choose your portal'],
    signIn: ['உள்நுழைக', 'Sign in'],
    username: ['பயனர் பெயர்', 'Username'],
    forgotEmployee: ['கடவுச்சொல் மறந்துவிட்டதா? தற்காலிக கடவுச்சொல் பெற நிர்வாகியை அணுகவும்.', 'Forgot your password? Contact Admin to verify your identity and receive a temporary password.'],
    password: ['கடவுச்சொல்', 'Password'],
    show: ['காட்டு', 'Show'],
    hide: ['மறை', 'Hide'],
    showPassword: ['கடவுச்சொல்லைக் காட்டு', 'Show password'],
    hidePassword: ['கடவுச்சொல்லை மறை', 'Hide password'],
    sample: ['மாதிரி உள்நுழைவு', 'Sample credentials'],
    fill: ['மாதிரியைப் பயன்படுத்து', 'Use sample login'],
    mobile: ['மொபைல் எண்', 'Mobile number'],
    mobileHint: ['சாரதா ஃபைனான்ஸில் பதிவு செய்த மொபைல் எண்ணை உள்ளிடவும்.', 'Enter the mobile number you registered with Saradha Finance.'],
    getOtp: ['OTP பெறுக', 'Get OTP'],
    sampleMobile: ['மாதிரி மொபைல் எண்', 'Sample mobile number'],
    useSampleMobile: ['மாதிரி எண்ணைப் பயன்படுத்து', 'Use sample number'],
    sampleOtpHint: ['மாதிரி OTP அடுத்த திரையில் தோன்றும்.', 'The sample OTP appears on the next screen.'],
    otpForNumber: ['இந்த எண்ணுக்கான 6 இலக்க OTP-ஐ உள்ளிடவும்', 'Enter the 6-digit OTP for'],
    otp: ['6 இலக்க OTP', '6-digit OTP'],
    sampleOtp: ['மாதிரி OTP', 'Sample OTP'],
    useSampleOtp: ['மாதிரி OTP-ஐ பயன்படுத்து', 'Use sample OTP'],
    verifyOtp: ['சரிபார்த்து உள்நுழைக', 'Verify and sign in'],
    changeMobile: ['எண்ணை மாற்று', 'Change mobile number'],
    resendOtp: ['மீண்டும் OTP பெறுக', 'Resend OTP'],
    otpSent: ['உங்கள் மொபைலுக்கு அனுப்பப்பட்ட SMS குறியீட்டை உள்ளிடவும்.', 'Enter the verification code sent by SMS to your phone.'],
    otpResent: ['OTP மீண்டும் கோரப்பட்டது. சமீபத்தில் பெற்ற குறியீட்டைப் பயன்படுத்தவும்.', 'OTP requested again. Use the most recently received code.'],
    all: ['அனைத்து தளங்கள்', 'All portals'],
    guide: ['வழிகாட்டி', 'Demo guide'],
    continue: ['தளத்தைத் திறக்கவும்', 'Continue to portal'],
    invalid: ['இந்த தளத்திற்கான பயனர் பெயர் அல்லது கடவுச்சொல் தவறானது.', 'The username or password is incorrect for this portal.'],
    mobileInvalid: ['10 இலக்க மொபைல் எண்ணை உள்ளிடவும்.', 'Enter a 10-digit mobile number.'],
    mobileUnknown: ['சாரதா ஃபைனான்ஸில் பதிவு செய்த எண்ணைச் சரிபார்க்கவும்.', 'Check the mobile number you registered with Saradha Finance.'],
    mobileShared: ['இந்த எண் ஒன்றுக்கு மேற்பட்ட கணக்குகளில் உள்ளது. நிர்வாகியை அணுகவும்.', 'This number is linked to more than one account. Ask an admin for help.'],
    otpInvalid: ['OTP தவறாக உள்ளது. மீண்டும் முயலவும்.', 'That OTP is incorrect. Try again.'],
    otpExpired: ['OTP காலாவதியானது. மீண்டும் OTP பெறுக.', 'This OTP has expired. Select Resend OTP.'],
    otpAccountChanged: ['பதிவு செய்த எண்ணைச் சரிபார்த்து மீண்டும் OTP பெறுக.', 'Check your registered number and get a new OTP.'],
    disabled: ['இந்த மாதிரி கணக்கு முடக்கப்பட்டுள்ளது. நிர்வாகியை அணுகவும்.', 'This sample account is disabled. Ask an admin to enable it.'],
    storage: ['இந்த உலாவியில் மாதிரி உள்நுழைவைச் சேமிக்க முடியவில்லை.', 'This browser could not save the sample sign-in.']
  };
  let language = 'ta';
  try { if (localStorage.getItem('saradha-demo-language') === 'en') language = 'en'; }
  catch { /* The current page still supports the language toggle. */ }
  const localized = pair => pair[language === 'ta' ? 0 : 1];
  const text = key => copy[key] ? localized(copy[key]) : key;
  const glyph = name => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
  const roleDescription = space => `<p data-role-description="${space}"></p>`;
  const formatMobile = number => `${number.slice(0, 5)} ${number.slice(5)}`;
  const shell = document.getElementById('portal-access');

  function homeContent() {
    const cards = Object.entries(roles).map(([space, info]) => `<a class="access-role-card" href="${service.signInPath(space)}">
      <span class="access-icon">${glyph(info.icon)}</span>
      <h2>${info.name}</h2>
      ${roleDescription(space)}
      <span class="access-role-action"><span data-access-copy="signIn"></span>${glyph('arrow-right')}</span>
    </a>`).join('');
    return `<div class="access-home">
      <h1 data-access-copy="choose"></h1>
      <div class="access-role-grid">${cards}</div>
    </div>`;
  }

  function passwordContent() {
    return `<form id="portal-login" method="post">
      <label for="portal-username"><span data-access-copy="username"></span>
        <input type="text" name="username" id="portal-username" autocomplete="username" autocapitalize="none"
          spellcheck="false" maxlength="64" aria-describedby="login-error" required>
      </label>
      <div class="access-password-field">
        <label for="portal-password" data-access-copy="password"></label>
        <div class="access-password">
          <input type="password" name="password" id="portal-password" autocomplete="current-password" maxlength="128" aria-describedby="login-error" required>
          <button type="button" id="reveal-password" aria-controls="portal-password" aria-pressed="false"></button>
        </div>
      </div>
      <div class="error access-error" id="login-error" role="alert"></div>
      <button class="button wide" type="submit" data-access-copy="signIn"></button>
      ${role === 'employee' ? '<p data-access-copy="forgotEmployee"></p>' : ''}
    </form>
    `;
  }

  function customerContent() {
    const mobile = null;
    return `<div id="customer-phone-step">
      <p class="access-instruction" id="customer-mobile-hint" data-access-copy="mobileHint"></p>
      <form id="customer-mobile-form" method="post">
        <div class="access-mobile-field">
          <label for="customer-mobile" data-access-copy="mobile"></label>
          <div class="access-mobile-input">
            <span aria-hidden="true">+91</span>
            <input type="tel" id="customer-mobile" name="mobile" autocomplete="tel-national" inputmode="numeric"
              maxlength="22" aria-describedby="customer-mobile-hint customer-mobile-error" required>
          </div>
        </div>
        <div class="error access-error" id="customer-mobile-error" role="alert"></div>
        <button class="button wide access-primary" type="submit" data-access-copy="getOtp"></button>
      </form>
      ${mobile ? `<section class="access-sample access-otp-sample" aria-labelledby="sample-mobile-label">
        <div><h2 id="sample-mobile-label" data-access-copy="sampleMobile"></h2><code>+91 ${formatMobile(mobile)}</code></div>
        <button class="access-fill" id="fill-mobile" type="button" data-access-copy="useSampleMobile"></button>
      </section>` : ''}
      <p class="access-demo-note" data-access-copy="sampleOtpHint"></p>
    </div>
    <div id="customer-otp-step" hidden>
      <p class="access-instruction" id="customer-otp-instruction"></p>
      <section class="access-sample access-otp-sample access-code-sample" aria-labelledby="sample-otp-label">
        <div><h2 id="sample-otp-label" data-access-copy="sampleOtp"></h2><code id="sample-otp-value"></code></div>
        <button class="access-fill" id="fill-otp" type="button" data-access-copy="useSampleOtp"></button>
      </section>
      <p id="customer-otp-status" class="access-demo-note" role="status"></p>
      <form id="customer-otp-form" method="post">
        <label for="customer-otp"><span data-access-copy="otp"></span>
          <input type="text" id="customer-otp" name="otp" autocomplete="one-time-code" inputmode="numeric"
            maxlength="6" aria-describedby="customer-otp-instruction customer-otp-error" required>
        </label>
        <div class="error access-error" id="customer-otp-error" role="alert"></div>
        <button class="button wide access-primary" type="submit" data-access-copy="verifyOtp"></button>
      </form>
      <div class="access-otp-actions">
        <button type="button" id="change-mobile" data-access-copy="changeMobile"></button>
        <button type="button" id="resend-otp" data-access-copy="resendOtp"></button>
      </div>
    </div>`;
  }

  function roleContent() {
    const info = roles[role];
    return `<div class="access-card">
      <div class="access-brand-panel">
        <img src="${'/assets/logo.jpg'}" alt="Saradha Finance">
        <div>
          <span class="access-icon">${glyph(info.icon)}</span>
          <h2>${info.name}</h2>
          ${roleDescription(role)}
        </div>
      </div>
      <div class="access-form-panel">
        <a class="access-back" href="/">${glyph('arrow-left')}<span data-access-copy="all"></span></a>
        <h1 id="access-heading"></h1>
        ${role === 'user' ? customerContent() : passwordContent()}
        ${service.signedInAccount(role) ? `<a class="access-continue" href="${service.portalPath(role, view)}" data-access-copy="continue"></a>` : ''}
      </div>
    </div>`;
  }

  document.body.insertAdjacentHTML('afterbegin', `<header class="classic-titlebar access-titlebar">
    <a class="classic-title access-title" href="/" aria-label="Saradha Finance portal selection">
      <img src="${'/assets/logo.jpg'}" alt=""><b>SARADHA FINANCE – PARAMAKUDI</b>
    </a>
    <div class="classic-controls">
      <a class="classic-guide" href="/help.html" data-access-copy="guide"></a>
      <button id="access-language" type="button">${glyph('language')}<span></span></button>
    </div>
  </header>`);
  shell.innerHTML = role ? roleContent() : homeContent();

  function formError(form, inputErrors) {
    const alert = form.querySelector('[role="alert"]');
    let code = '';
    return (next = code) => {
      code = next;
      alert.textContent = code ? text(code) : '';
      for (const input of form.querySelectorAll('input')) {
        if (inputErrors.includes(code)) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      }
    };
  }

  function openPortal(form) {
    form.reset();
    window.location.replace(service.portalPath(role, view));
  }

  function bindPasswordForm() {
    const form = document.getElementById('portal-login');
    const password = document.getElementById('portal-password');
    const reveal = document.getElementById('reveal-password');
    const setError = formError(form, ['invalid']);

    function updatePasswordButton() {
      const visible = password.type === 'text';
      reveal.textContent = text(visible ? 'hide' : 'show');
      reveal.setAttribute('aria-label', text(visible ? 'hidePassword' : 'showPassword'));
      reveal.setAttribute('aria-pressed', String(visible));
    }

    reveal.addEventListener('click', () => {
      password.type = password.type === 'password' ? 'text' : 'password';
      updatePasswordButton();
    });
    form.addEventListener('input', () => setError(''));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('[type=submit]');
      button.disabled = true;
      try {
        const data = new FormData(form);
        const result = await service.signIn(role, data.get('username'), data.get('password'));
        if (result === 'mfa') window.location.replace('/security.html');
        else openPortal(form);
      } catch (error) { setError(error.message); }
      finally { button.disabled = false; }
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) {
        form.reset();
        password.type = 'password';
        updatePasswordButton();
        setError('');
      }
    });
    return () => {
      updatePasswordButton();
      setError();
    };
  }

  function bindCustomerForm() {
    const mobileForm = document.getElementById('customer-mobile-form');
    const mobileInput = document.getElementById('customer-mobile');
    const phoneStep = document.getElementById('customer-phone-step');
    const otpForm = document.getElementById('customer-otp-form');
    const otpInput = document.getElementById('customer-otp');
    const otpStep = document.getElementById('customer-otp-step');
    const instruction = document.getElementById('customer-otp-instruction');
    const sample = document.getElementById('sample-otp-value');
    const status = document.getElementById('customer-otp-status');
    const setMobileError = formError(mobileForm, ['mobileInvalid', 'mobileUnknown', 'mobileShared']);
    const setOtpError = formError(otpForm, ['otpInvalid']);
    let mobile = '';
    let resent = false;

    function updateCopy() {
      instruction.textContent = mobile ? `${text('otpForNumber')} ••••••${mobile.slice(-4)}.` : '';
      status.textContent = resent ? text('otpResent') : mobile && !service.config.localOtp ? text('otpSent') : '';
      setMobileError();
      setOtpError();
    }

    function showNumberStep(focus = true) {
      service.cancelCustomerOtp();
      mobile = '';
      resent = false;
      otpForm.reset();
      sample.textContent = '';
      otpStep.hidden = true;
      phoneStep.hidden = false;
      setMobileError('');
      setOtpError('');
      updateCopy();
      if (focus) mobileInput.focus();
    }

    async function issueOtp(value, resend = false) {
      const result = await service.requestCustomerOtp(value);
      if (result.status !== 'ok') {
        showNumberStep();
        setMobileError(result.status);
        return;
      }
      mobile = result.mobile;
      resent = resend;
      mobileInput.value = formatMobile(mobile);
      otpForm.reset();
      sample.textContent = result.code || '';
      document.querySelector('.access-code-sample').hidden = !result.code;
      phoneStep.hidden = true;
      otpStep.hidden = false;
      setOtpError('');
      updateCopy();
      otpInput.focus();
    }

    mobileInput.addEventListener('input', () => setMobileError(''));
    otpInput.addEventListener('input', () => setOtpError(''));
    document.getElementById('fill-mobile')?.addEventListener('click', () => {
      mobileInput.value = formatMobile(service.sampleCustomerMobile());
      setMobileError('');
      mobileForm.querySelector('[type=submit]').focus();
    });
    mobileForm.addEventListener('submit', async event => {
      event.preventDefault();
      const button = mobileForm.querySelector('[type=submit]');
      button.disabled = true;
      try { await issueOtp(mobileInput.value); } catch (error) { setMobileError(error.message); }
      finally { button.disabled = false; }
    });
    document.getElementById('fill-otp').addEventListener('click', () => {
      otpInput.value = sample.textContent;
      setOtpError('');
      otpForm.querySelector('[type=submit]').focus();
    });
    document.getElementById('change-mobile').addEventListener('click', () => showNumberStep());
    document.getElementById('resend-otp').addEventListener('click', async event => {
      event.target.disabled = true;
      try { await issueOtp(mobile, true); } catch (error) { setOtpError(error.message); }
      finally { event.target.disabled = false; }
    });
    otpForm.addEventListener('submit', async event => {
      event.preventDefault();
      const button = otpForm.querySelector('[type=submit]');
      button.disabled = true;
      try { await service.verifyCustomerOtp(otpInput.value); openPortal(otpForm); }
      catch (error) { setOtpError(error.message); }
      finally { button.disabled = false; }
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) showNumberStep(false);
    });
    return updateCopy;
  }

  const updateRoleCopy = role === 'user' ? bindCustomerForm() : role ? bindPasswordForm() : null;
  function applyLanguage() {
    document.documentElement.lang = language;
    document.querySelectorAll('[data-access-copy]').forEach(element => {
      element.textContent = text(element.dataset.accessCopy);
    });
    document.querySelectorAll('[data-role-description]').forEach(element => {
      element.textContent = localized(roles[element.dataset.roleDescription].description);
    });
    document.querySelector('#access-language span').textContent = language === 'ta' ? 'English' : 'தமிழ்';
    if (role) {
      document.getElementById('access-heading').textContent = localized(roles[role].heading);
      updateRoleCopy();
    }
  }

  document.getElementById('access-language').addEventListener('click', () => {
    language = language === 'ta' ? 'en' : 'ta';
    try { localStorage.setItem('saradha-demo-language', language); } catch { /* Optional preference. */ }
    applyLanguage();
  });
  copy.sampleOtpHint = service.config.localOtp ? ['உள்ளூர் சோதனை OTP அடுத்த திரையில் தோன்றும்.', 'A local development OTP appears on the next screen.'] : ['பதிவு செய்த மொபைல் எண்ணுக்கு OTP அனுப்பப்படும்.', 'An OTP will be sent to your registered mobile number.'];
  copy.sampleOtp = ['உள்ளூர் சோதனை OTP', 'Local development OTP'];
  copy.guide = ['உதவி', 'Help'];
  applyLanguage();
})();