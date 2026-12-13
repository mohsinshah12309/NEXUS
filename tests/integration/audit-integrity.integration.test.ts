import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { AUDIT_APPEND_ONLY_SQL } from '../../apps/api/src/modules/audit/audit-integrity';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'prevents audit update, delete and truncate at the database boundary',
  async () => {
    const schema = `phase97_${randomUUID().replaceAll('-', '')}`,
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query('CREATE TABLE audit_logs (id integer PRIMARY KEY, value text)');
      await Promise.all([pool.query(AUDIT_APPEND_ONLY_SQL), pool.query(AUDIT_APPEND_ONLY_SQL)]);
      await pool.query("INSERT INTO audit_logs VALUES (1, 'original')");
      for (const sql of [
        "UPDATE audit_logs SET value='changed'",
        'DELETE FROM audit_logs',
        'TRUNCATE audit_logs',
      ])
        await expect(pool.query(sql)).rejects.toThrow('append-only');
      expect((await pool.query('SELECT value FROM audit_logs')).rows).toEqual([
        { value: 'original' },
      ]);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
