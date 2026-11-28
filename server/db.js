import pg from 'pg';
import { rootCertificates } from 'node:tls';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

pg.types.setTypeParser(20, value => {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error('Database integer is outside the supported range.');
  return number;
});
pg.types.setTypeParser(1082, value => value);

export function createPool(config) {
  const connectionUrl=new URL(config.databaseUrl);
  // pg connection-string SSL parameters override the explicit ssl object. Keep verification mandatory.
  for(const key of ['ssl','sslmode','sslcert','sslkey','sslrootcert','sslpassword']) connectionUrl.searchParams.delete(key);
  return new pg.Pool({
    connectionString: connectionUrl.toString(),
    ssl: config.databaseSsl ? { rejectUnauthorized: true, ca: config.databaseCa ? [...rootCertificates,config.databaseCa] : undefined } : false,
    max: config.databasePoolMax || 10,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
  });
}

export async function transaction(pool, callback, exclusive = false) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(exclusive ? 'SELECT pg_advisory_xact_lock(72943812)' : 'SELECT pg_advisory_xact_lock_shared(72943812)');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function migrate(pool) {
  const directory = new URL('../supabase/migrations/', import.meta.url);
  await transaction(pool, async client => {
    await client.query('CREATE SCHEMA IF NOT EXISTS saradha_private');
    await client.query(`CREATE TABLE IF NOT EXISTS saradha_private.migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
      const sql = await readFile(new URL(name, directory), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previous = (await client.query('SELECT checksum FROM saradha_private.migrations WHERE name=$1', [name])).rows[0];
      if (previous && previous.checksum !== checksum) throw new Error(`Applied migration ${name} was changed. Add a new migration instead.`);
      if (!previous) {
        await client.query(sql);
        await client.query('INSERT INTO saradha_private.migrations(name,checksum) VALUES($1,$2)', [name, checksum]);
      }
    }
  }, true);
}
