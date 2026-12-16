import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'rolls back interrupted writes and reconnects through the same pool',
  async () => {
    const pool = new Pool({
      connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
      max: 1,
      connectionTimeoutMillis: 3000,
    });
    const table = 'phase129_' + randomUUID().replaceAll('-', '');
    try {
      await pool.query('CREATE TABLE ' + table + ' (id integer)');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('INSERT INTO ' + table + ' VALUES (1)');
        await expect(
          client.query('SELECT pg_terminate_backend(pg_backend_pid())')
        ).rejects.toMatchObject({ code: '57P01' });
      } finally {
        client.release(true);
      }
      expect((await pool.query('SELECT * FROM ' + table)).rows).toEqual([]);
      expect((await pool.query('INSERT INTO ' + table + ' VALUES (2) RETURNING id')).rows).toEqual([
        { id: 2 },
      ]);
    } finally {
      try {
        await pool.query('DROP TABLE IF EXISTS ' + table);
      } finally {
        await pool.end();
      }
    }
  }
);
