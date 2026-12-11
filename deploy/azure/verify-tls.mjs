// Execution-specific migration-job override; never prints credentials/errors.
import pg from 'pg';
import { postgresPoolConfig } from '/app/backend/src/deployment-config.js';
let client;
try {
  if (process.env.DATABASE_SSL_MODE !== 'verify-full') throw new Error();
  const url = new URL(process.env.DATABASE_URL);
  if (url.hostname !== process.env.HARBORX_PG_HOST ||
      decodeURIComponent(url.pathname) !== '/' + process.env.HARBORX_DATABASE) throw new Error();
  client = new pg.Client(postgresPoolConfig(process.env.DATABASE_URL));
  await client.connect();
  const stream = client.connection.stream;
  if (!stream.encrypted || !stream.authorized) throw new Error();
  const { rows } = await client.query("SELECT current_database() AS db, current_setting('server_version_num')::int AS version");
  if (rows[0].db !== process.env.HARBORX_DATABASE || rows[0].version < 170000 || rows[0].version >= 180000) throw new Error();
  console.log('HarborX PostgreSQL 17 TLS verification succeeded.');
} catch {
  console.error('HarborX database TLS/connectivity/version verification failed.');
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});
}
