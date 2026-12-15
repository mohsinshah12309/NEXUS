import { expect, it } from 'vitest';

import { BoundedPostgresPool, DatabaseCapacityError } from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'bounds promise and callback pool admission and recovers after release',
  async () => {
    const pool = new BoundedPostgresPool(
      {
        connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
        max: 1,
        connectionTimeoutMillis: 2000,
      },
      1
    );
    try {
      const held = await pool.connect();
      const queued = pool.connect();
      expect(pool.waitingCount).toBe(1);
      await expect(pool.connect()).rejects.toBeInstanceOf(DatabaseCapacityError);
      await expect(pool.query('SELECT 1')).rejects.toBeInstanceOf(DatabaseCapacityError);
      await new Promise<void>((resolve, reject) =>
        pool.connect((err, client) => {
          try {
            expect(err).toBeInstanceOf(DatabaseCapacityError);
            expect(client).toBeUndefined();
            resolve();
          } catch (error) {
            reject(error);
          }
        })
      );
      held.release();
      const admitted = await queued;
      admitted.release();
      expect((await pool.query('SELECT 1 AS ok')).rows[0].ok).toBe(1);
      expect(pool.waitingCount).toBe(0);
      let peak = 0;
      const burst = Array.from({ length: 20 }, () => {
        const pending = pool.connect();
        peak = Math.max(peak, pool.waitingCount);
        return pending.then((client) => client.release());
      });
      const results = await Promise.allSettled(burst);
      expect(peak).toBeLessThanOrEqual(1);
      expect(results.some((item) => item.status === 'fulfilled')).toBe(true);
      expect(results.some((item) => item.status === 'rejected')).toBe(true);
      expect(pool.waitingCount).toBe(0);
    } finally {
      await pool.end();
    }
  }
);

it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'allows idle reuse with zero waiting capacity while rejecting busy admission',
  async () => {
    const pool = new BoundedPostgresPool(
      {
        connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
        max: 1,
        connectionTimeoutMillis: 2000,
      },
      0
    );
    try {
      const first = await pool.connect();
      first.release();
      const second = await pool.connect();
      try {
        await expect(pool.connect()).rejects.toBeInstanceOf(DatabaseCapacityError);
      } finally {
        second.release();
      }
      expect((await pool.query('SELECT 1 AS ok')).rows[0].ok).toBe(1);
    } finally {
      await pool.end();
    }
  }
);
