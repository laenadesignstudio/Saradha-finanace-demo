import express from 'express';
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';
import { AuthService } from './auth.js';
import { AppError, requireCondition } from './errors.js';
import { readResource, changeTrash, createLoan, recordPayment, voidPayment, editInstallment, saveSettings } from './domain.js';
import { exportFinancial, importFinancial } from './backup.js';
import { indiaToday } from './validation.js';
import { startMobileChange, verifyMobileChange } from './mobile-change.js';

export function createApp(pool, config) {
  const app = express();
  const auth = new AuthService(pool, config);
  app.disable('x-powered-by');
  app.set('trust proxy',config.trustProxy || false);
  app.set('query parser', 'simple');
  app.use(helmet({
    strictTransportSecurity: config.production ? undefined : false,
    contentSecurityPolicy: { directives: { 'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:'], 'connect-src': ["'self'"], 'upgrade-insecure-requests': config.production ? [] : null } },
  }));
  app.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) && request.get('origin') !== config.origin) {
      return next(new AppError(403, 'This request did not come from the application.'));
    }
    next();
  });
  app.use(express.json({ limit: '10mb' }));
  app.get('/api/health', async (request, response) => {
    await pool.query('SELECT 1');
    response.json({ ok: true });
  });
  app.get('/api/config', async (request, response) => {
    const { initialized } = (await pool.query('SELECT initialized FROM settings WHERE id=1')).rows[0];
    response.json({ ok: true, data: { today: indiaToday(), authMode: config.authMode, localOtp: config.authMode === 'local' && config.smsProvider!=='twilio', initialized } });
  });
  app.post('/api/auth/setup', async (request, response) => {
    await auth.limit('setup-ip', '', request.ip, 10);
    response.json({ ok: true, data: await auth.setupAdmin(request.body) });
  });
  app.post('/api/auth/login', async (request, response) => response.json({ ok: true, data: await auth.login(request, response, request.body) }));
  app.post('/api/auth/otp/request', async (request, response) => response.json({ ok: true, data: await auth.requestOtp(request, response, request.body) }));
  app.post('/api/auth/otp/verify', async (request, response) => response.json({ ok: true, data: await auth.verifyOtp(request, response, request.body) }));
  app.get('/api/auth/session', async (request, response) => {
    const session = await auth.session(request, request.query.space, true);
    response.json({ ok: true, data: { user: session.user, csrf: session.csrf, mfaRequired: session.mfaRequired } });
  });
  app.post('/api/auth/logout', async (request, response) => {
    const session = await auth.session(request, request.body.space, true);
    auth.checkCsrf(request, session);
    response.json({ ok: true, data: await auth.logout(request, response, session) });
  });
  app.get('/api/auth/mfa', async (request, response) => {
    const session = await auth.session(request, 'admin', true);
    response.json({ ok: true, data: await auth.mfaStatus(session) });
  });
  app.post('/api/auth/mfa/:action', async (request, response) => {
    const session = await auth.session(request, 'admin', true);
    auth.checkCsrf(request, session);
    requireCondition(['enroll', 'verify'].includes(request.params.action), 404, 'Unknown verification action.');
    const data = request.params.action === 'enroll' ? await auth.mfaEnroll(session) : await auth.mfaVerify(session, request.body);
    response.json({ ok: true, data });
  });
  app.get('/api/:space/:resource', async (request, response) => {
    const { space, resource } = request.params;
    const session = await auth.session(request, space);
    const data = resource === 'backup' ? await exportFinancial(pool, session.user) : await readResource(pool, session.user, resource, request.query);
    response.json({ ok: true, data });
  });
  app.post('/api/:space/:resource', async (request, response) => {
    const { space, resource } = request.params;
    const session = await auth.session(request, space, false, resource === 'password');
    auth.checkCsrf(request, session);
    const handlers = {
      'mobile-change-request': () => startMobileChange(auth,session.user,session.tokenHash,request.body),
      'mobile-change-verify': () => verifyMobileChange(auth,session.user,session.tokenHash,request.body),
      retention: () => auth.runRetention(session.user),
      trash: () => changeTrash(pool, session.user, request.body),
      restore: () => changeTrash(pool, session.user, request.body, true),
      customer: () => auth.saveCustomer(session.user, request.body),
      loan: () => createLoan(pool, session.user, request.body),
      payment: () => recordPayment(pool, session.user, request.body),
      foreclosure: () => recordPayment(pool, session.user, request.body, true),
      void: () => voidPayment(pool, session.user, request.body),
      installment: () => editInstallment(pool, session.user, request.body),
      settings: () => saveSettings(pool, session.user, request.body),
      account: () => auth.createAccount(session.user, request.body),
      'employee-password-reset': () => auth.resetEmployeePassword(session.user, request.body),
      'account-update': () => auth.changeAccount(session.user, request.body),
      password: () => auth.changePassword(session.user, request.body),
      import: () => importFinancial(pool, session.user, request.body),
    };
    requireCondition(Object.hasOwn(handlers, resource), 404, 'Unknown endpoint.');
    response.json({ ok: true, data: await handlers[resource]() });
  });
  app.use('/api', (request, response) => response.status(404).json({ ok: false, error: 'Unknown endpoint.' }));
  const publicDirectory = fileURLToPath(new URL('../public/', import.meta.url));
  app.use(express.static(publicDirectory, { index: 'index.html', dotfiles: 'deny', etag: false }));
  app.use((request, response) => response.status(404).type('text/plain').send('Page not found.'));
  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    const conflict = ['23505', '23503'].includes(error.code);
    const status = error instanceof AppError ? error.status : conflict ? 409 : error.type === 'entity.too.large' ? 413 : error.type === 'entity.parse.failed' ? 422 : 500;
    if (status === 500) console.error('Request failed', { code: error.code || error.name, path: request.path });
    const message = error instanceof AppError ? error.message : conflict ? 'This record already exists or is linked to another record.'
      : status === 413 ? 'The file is too large.' : status === 422 ? 'Send valid JSON data.' : 'The operation could not be completed. Please try again.';
    response.status(status).json({ ok: false, error: message });
  });
  return app;
}
