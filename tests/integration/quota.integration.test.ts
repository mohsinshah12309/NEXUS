import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { PostgresQuotaStore, QuotaExceededError } from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'atomically reserves quotas, binds retries, refunds confirmed usage and blocks provider overruns',
  async () => {
    const schema = 'quota_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 4 });
    const org = randomUUID(),
      limits = (): { requests: number; executions: number; tokens: number } => ({
        requests: 5,
        executions: 1,
        tokens: 10,
      });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const store = new PostgresQuotaStore(pool, limits);
      await Promise.all(
        Array.from({ length: 4 }, () => new PostgresQuotaStore(pool, limits).initialize())
      );
      const race = await Promise.allSettled(
        Array.from({ length: 12 }, (_, i) =>
          new PostgresQuotaStore(pool, limits).reserve(org, 'request:' + i, 'requests', 2)
        )
      );
      expect(race.filter((value) => value.status === 'fulfilled')).toHaveLength(2);
      expect(
        (
          await pool.query(
            'SELECT used FROM organization_quota_counters WHERE organization_id=$1 AND kind=$2',
            [org, 'requests']
          )
        ).rows[0]?.used
      ).toBe('4');
      await Promise.all(
        Array.from({ length: 8 }, () => store.reserve(org, 'execution:one', 'executions', 1))
      );
      expect(
        (
          await pool.query(
            'SELECT * FROM organization_quota_reservations WHERE organization_id=$1 AND kind=$2',
            [org, 'executions']
          )
        ).rows
      ).toHaveLength(1);
      await expect(store.reserve(org, 'execution:two', 'executions', 1)).rejects.toBeInstanceOf(
        QuotaExceededError
      );
      await expect(store.reserve(org, 'execution:one', 'executions', 2)).rejects.toThrow(
        'conflict'
      );
      await store.reserve(randomUUID(), 'execution:one', 'executions', 1);
      await store.reserve(org, 'tokens:one', 'tokens', 8);
      await store.settle(org, 'tokens:one', 3);
      await store.settle(org, 'tokens:one', 3);
      await expect(store.settle(org, 'tokens:one', 4)).rejects.toThrow('conflict');
      await store.reserve(org, 'tokens:pending', 'tokens', 7);
      await expect(store.reserve(org, 'tokens:blocked', 'tokens', 1)).rejects.toBeInstanceOf(
        QuotaExceededError
      );
      const overrun = randomUUID();
      await store.reserve(overrun, 'model', 'tokens', 2);
      await expect(store.settle(overrun, 'model', 3)).rejects.toThrow('overrun');
      await expect(store.reserve(overrun, 'next', 'tokens', 1)).rejects.toBeInstanceOf(
        QuotaExceededError
      );
      expect(
        (
          await pool.query(
            'SELECT used,blocked FROM organization_quota_counters WHERE organization_id=$1',
            [overrun]
          )
        ).rows[0]
      ).toMatchObject({ used: '3', blocked: true });
      const tx = await pool.connect();
      try {
        await tx.query('BEGIN');
        await store.reserveInTransaction(tx, 'rollback', 'job', 'executions', 1);
        await tx.query('ROLLBACK');
      } finally {
        tx.release();
      }
      expect(
        (
          await pool.query(
            'SELECT * FROM organization_quota_reservations WHERE organization_id=$1',
            ['rollback']
          )
        ).rows
      ).toHaveLength(0);
      await expect(store.settle('foreign', 'tokens:one', 0)).rejects.toThrow('unavailable');
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
