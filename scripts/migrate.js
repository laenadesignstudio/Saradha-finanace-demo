import { loadConfig } from '../server/config.js';
import { createPool, migrate } from '../server/db.js';

const pool = createPool(loadConfig());
try {
  await migrate(pool);
  console.log('Database migrations applied.');
} finally {
  await pool.end();
}
