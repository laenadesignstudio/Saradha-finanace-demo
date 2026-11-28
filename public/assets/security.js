const service = window.SaradhaAPI;
const form = document.getElementById('mfa-form');
const error = document.getElementById('mfa-error');
let factorId;

try {
  if (!service.signedInAccount('admin')) {
    window.location.replace('/admin/login/');
  } else if (service.config.authMode === 'local') {
    document.getElementById('mfa-instruction').textContent = 'Local development uses the administrator password. Authenticator verification is enforced when Supabase authentication is enabled.';
    form.hidden = true;
  } else {
    const status = await service.mfaStatus();
    if (status.factors.length) {
      factorId = status.factors[0].id;
      document.getElementById('mfa-instruction').textContent = 'Enter the six-digit code from your authenticator app.';
    } else {
      const factor = await service.mfaEnroll();
      factorId = factor.id;
      const image = document.getElementById('mfa-qr');
      if (!factor.qrCode.startsWith('data:image/svg+xml;')) throw new Error('The authenticator QR code could not be loaded.');
      image.src = factor.qrCode;
      image.hidden = false;
      document.getElementById('mfa-secret').textContent = factor.secret;
      document.getElementById('mfa-instruction').textContent = 'Scan this code using your authenticator app, then enter its six-digit code. Keep your authenticator recovery information safe.';
    }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      error.textContent = '';
      try {
        await service.mfaVerify(factorId, form.elements.code.value);
        window.location.replace('/admin/');
      } catch (failure) { error.textContent = failure.message; }
      finally { button.disabled = false; }
    });
  }
} catch (failure) { error.textContent = failure.message; form.hidden = true; }
