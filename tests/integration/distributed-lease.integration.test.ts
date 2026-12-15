import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it, vi } from 'vitest';

import { PostgresLeaseStore, LeaseLostError } from '@nexus/shared';

import { runLeaseMaintenance } from '../../apps/worker/src/maintenance';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'fences expired owners, serializes contenders and rolls back stale writes',
  async () => {
    const schema = 'lease_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 4 });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const a = new PostgresLeaseStore(pool),
        b = new PostgresLeaseStore(pool);
      const race = await Promise.all([a.acquire('job'), b.acquire('job')]);
      const first = race.find((value) => value !== null);
      if (first === undefined || first === null) throw new Error('No leader');
      expect(race.filter(Boolean)).toHaveLength(1);
      expect(await a.renew(first)).toBe(true);
      await pool.query(
        `UPDATE distributed_leases SET expires_at=clock_timestamp()-interval '1 second'`
      );
      const second = await b.acquire('job');
      if (second === null) throw new Error('No failover');
      expect(BigInt(second.fence)).toBeGreaterThan(BigInt(first.fence));
      expect(await a.release(first)).toBe(false);
      expect(await a.renew(first)).toBe(false);
      const work = vi.fn();
      await expect(a.withFence(first, work)).rejects.toBeInstanceOf(LeaseLostError);
      expect(work).not.toHaveBeenCalled();
      await pool.query('CREATE TABLE effects(value integer)');
      await expect(
        b.withFence(second, async (db) => {
          await db.query('INSERT INTO effects VALUES(1)');
          await db.query(
            `UPDATE distributed_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE name='job'`
          );
        })
      ).rejects.toBeInstanceOf(LeaseLostError);
      expect((await pool.query('SELECT * FROM effects')).rowCount).toBe(0);
      expect(await b.release(second)).toBe(true);
      await pool.query(
        `CREATE TABLE request_rate_buckets(expires_at timestamptz);INSERT INTO request_rate_buckets VALUES(clock_timestamp()-interval '1 day'),(clock_timestamp()+interval '1 day')`
      );
      expect(await runLeaseMaintenance(a)).toBe(1);
      expect((await pool.query('SELECT * FROM request_rate_buckets')).rowCount).toBe(1);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }
);
