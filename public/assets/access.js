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
    username: role === 'user' ? ['உள்நுழைவு ஐடி', 'Login ID (for example SF20271)'] : ['பயனர் பெயர்', 'Username'],
    forgotEmployee: ['கடவுச்சொல் மறந்துவிட்டதா? தற்காலிக கடவுச்சொல் பெற நிர்வாகியை அணுகவும்.', 'Forgot your password? Contact Admin to verify your identity and receive a temporary password.'],
    password: ['கடவுச்சொல்', 'Password'],
    show: ['காட்டு', 'Show'],
    hide: ['மறை', 'Hide'],
    showPassword: ['கடவுச்சொல்லைக் காட்டு', 'Show password'],
    hidePassword: ['கடவுச்சொல்லை மறை', 'Hide password'],
    sample: ['மாதிரி உள்நுழைவு', 'Sample credentials'],
    fill: ['மாதிரியைப் பயன்படுத்து', 'Use sample login'],
    all: ['அனைத்து தளங்கள்', 'All portals'],
    guide: ['வழிகாட்டி', 'Demo guide'],
    continue: ['தளத்தைத் திறக்கவும்', 'Continue to portal'],
    invalid: ['இந்த தளத்திற்கான பயனர் பெயர் அல்லது கடவுச்சொல் தவறானது.', 'The username or password is incorrect for this portal.'],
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
      ${['employee','user'].includes(role) ? '<p data-access-copy="forgotEmployee"></p>' : ''}
    </form>
    `;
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
        ${passwordContent()}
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
        await service.signIn(role, data.get('username'), data.get('password'));
        openPortal(form);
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


  const updateRoleCopy = role ? bindPasswordForm() : null;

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
  copy.guide = ['உதவி', 'Help'];
  applyLanguage();
})();