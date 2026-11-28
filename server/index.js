import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { createApp } from './app.js';
import { AuthService } from './auth.js';

const config = loadConfig();
const pool = createPool(config);
await migrate(pool);
const retention = new AuthService(pool, config);
let retentionRunning = false;
async function cleanupCustomers() {
  if (retentionRunning) return;
  retentionRunning = true;
  try {
    let retired = 0, pending = 0, pendingLogins = 0;
    for (let batch = 0; batch < 10; batch++) {
      const result = await retention.retireExpiredCustomers();
      retired += result.retired; pending += result.pending; pendingLogins = result.pending_logins;
      if (result.retired + result.pending < 25 || result.pending || pendingLogins) break;
    }
    if (retired || pending || pendingLogins) console.log('Customer retention cleanup', { retired, pending, pending_logins:pendingLogins });
  } catch { console.error('Customer retention cleanup failed; review the database and provider connection.'); }
  finally { retentionRunning = false; }
}
await cleanupCustomers();
const retentionTimer = setInterval(cleanupCustomers, 60 * 60 * 1000);
retentionTimer.unref();
const app = createApp(pool, config);
const server = app.listen(config.port, config.host, () => {
  console.log(`Saradha Finance is ready at ${config.origin}`);
});

async function close() {
  clearInterval(retentionTimer);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
