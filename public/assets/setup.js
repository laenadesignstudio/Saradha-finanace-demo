const service = window.SaradhaAPI;
const form = document.getElementById('setup-form');
if (service.config.initialized) {
  form.hidden = true;
  document.getElementById('setup-result').textContent = 'Installation is complete. Open the Admin sign-in page.';
} else {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    const error = form.querySelector('[role=alert]');
    button.disabled = true;
    error.textContent = '';
    try {
      await service.setup(Object.fromEntries(new FormData(form)));
      form.reset();
      form.hidden = true;
      document.getElementById('setup-result').textContent = 'Administrator created. You can now sign in.';
    } catch (failure) { error.textContent = failure.message; }
    finally { button.disabled = false; }
  });
}
