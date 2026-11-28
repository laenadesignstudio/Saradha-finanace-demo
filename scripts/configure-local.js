import { randomBytes } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const path = fileURLToPath(new URL('../.env', import.meta.url));
const password = randomBytes(32).toString('hex');
const setupKey = randomBytes(32).toString('hex');
try {
  const file = await open(path, 'wx', 0o600);
  try {
    await file.writeFile([
      'NODE_ENV=development', 'AUTH_MODE=local', 'APP_ORIGIN=http://localhost:8080', 'HOST=127.0.0.1', 'PORT=8080',
      `DATABASE_URL=postgresql://saradha_app:${password}@127.0.0.1:5433/saradha_finance`,
      `POSTGRES_PASSWORD=${password}`, `TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('hex')}`,
      `SETUP_KEY=${setupKey}`, 'DB_SSL=false', 'SUPABASE_URL=', 'SUPABASE_ANON_KEY=', 'SUPABASE_SERVICE_ROLE_KEY=', '',
    ].join('\n'));
  } finally { await file.close(); }
  console.log('Local configuration created in .env.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Using the existing local configuration.');
}
const contents = await readFile(path, 'utf8');
const key = contents.match(/^SETUP_KEY=(.+)$/m)?.[1];
console.log(`Installation key for the local setup screen: ${key || 'Read SETUP_KEY in your .env file'}`);
