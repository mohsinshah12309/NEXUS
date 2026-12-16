import { readFileSync } from 'node:fs';

import { parse } from 'dotenv';

import {
  createPostgresClient,
  getPostgresConfigFromEnv,
} from '../packages/shared/src/database/postgres';
async function main(): Promise<void> {
  const env = parse(readFileSync('.env'));
  const url = new URL(env['DATABASE_URL'] ?? '');
  const ref = process.argv[2];
  if (
    !ref ||
    !/^[a-z0-9]{20}$/.test(ref) ||
    !(
      url.hostname === 'db.' + ref + '.supabase.co' ||
      (url.hostname.endsWith('.pooler.supabase.com') && url.username === 'postgres.' + ref)
    )
  )
    throw Error('Project mismatch');
  const pool = createPostgresClient(
    getPostgresConfigFromEnv({ ...env, NODE_ENV: 'production', PG_SSL: 'true' })
  ).pool;
  try {
    const db = await pool.connect();
    try {
      await db.query('BEGIN READ ONLY');
      await db.query("SET LOCAL statement_timeout='5s'");
      const result = await db.query(
        "SELECT 1 AS ok,now() AS checked_at,count(*) AS visible_tables,count(*) FILTER (WHERE table_name='executions') AS executions_table FROM information_schema.tables WHERE table_schema='public'"
      );
      console.log(result.rows[0]);
      await db.query('ROLLBACK');
    } finally {
      db.release(true);
    }
  } finally {
    await pool.end();
  }
}
void main().catch((e: unknown) => {
  console.error('Database probe failed', (e as { code?: string }).code ?? 'configuration');
  process.exitCode = 1;
});
