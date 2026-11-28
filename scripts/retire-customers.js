import { loadConfig } from '../server/config.js';
import { createPool, migrate } from '../server/db.js';
import { AuthService } from '../server/auth.js';
const config = loadConfig();
const pool = createPool(config);
try {
  await migrate(pool);
  const auth = new AuthService(pool, config);
  let retired = 0, pending = 0, pendingLogins = 0;
  for (let batch = 0; batch < 10; batch++) {
    const result = await auth.retireExpiredCustomers(); retired += result.retired; pending += result.pending; pendingLogins = result.pending_logins;
    if (result.retired + result.pending < 25 || result.pending || pendingLogins) break;
  }
  console.log(JSON.stringify({ retired, pending, pending_logins:pendingLogins }));
  if (pending || pendingLogins) process.exitCode = 1;
} finally { await pool.end(); }
