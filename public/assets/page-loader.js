import './api.js';

const service = window.SaradhaAPI;
const path = window.location.pathname;
const space = document.body.dataset.space || new URLSearchParams(window.location.search).get('space');
try {
  await service.initialize(space);
  if (!service.config.initialized && path !== '/setup.html') {
    window.location.replace('/setup.html');
  } else if (document.body.dataset.page === 'setup') {
    await import('./setup.js');
  } else if (document.body.dataset.page === 'security') {
    await import('./security.js');
  } else if (path === '/document.html') {
    await import('./workspace-copy.js');
    await import('./document.js');
  } else if (space && !path.includes('/login/')) {
    if (!service.signedInAccount(space)) window.location.replace(service.signInPath(space));
    else {
      await import('./workspace-copy.js');
      await import('./workspace.js');
      await import('./app.js');
    }
  } else {
    await import('./access.js');
  }
} catch (error) {
  const message = document.createElement('p');
  message.className = 'error';
  message.textContent = error.message;
  document.body.append(message);
}
