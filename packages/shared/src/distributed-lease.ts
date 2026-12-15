import { randomUUID } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
export interface DistributedLease {
  readonly name: string;
  readonly owner: string;
  readonly fence: string;
}
export class LeaseLostError extends Error {
  constructor() {
    super('Distributed lease expired or ownership changed');
  }
}
export class PostgresLeaseStore {
  private ready: Promise<void> | undefined;
  constructor(private readonly pool: Pool) {}
  async initialize(): Promise<void> {
    this.ready ??= this.pool
      .query(
        `DO $$ BEGIN PERFORM pg_advisory_xact_lock(hashtext('nexus-lease-schema')); END $$; CREATE TABLE IF NOT EXISTS distributed_leases(name text PRIMARY KEY,owner uuid NOT NULL,fence bigint NOT NULL CHECK(fence>0),expires_at timestamptz NOT NULL)`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }
  async acquire(name: string, ttlMs = 30000): Promise<DistributedLease | null> {
    z.string()
      .regex(/^[a-z0-9:_-]{1,100}$/)
      .parse(name);
    z.number().int().min(100).max(300000).parse(ttlMs);
    await this.initialize();
    const owner = randomUUID();
    const result = await this.pool.query<{ fence: string }>(
      `INSERT INTO distributed_leases(name,owner,fence,expires_at) VALUES($1,$2,1,clock_timestamp()+$3*interval '1 millisecond') ON CONFLICT(name) DO UPDATE SET owner=EXCLUDED.owner,fence=distributed_leases.fence+1,expires_at=clock_timestamp()+$3*interval '1 millisecond' WHERE distributed_leases.expires_at<=clock_timestamp() RETURNING fence`,
      [name, owner, ttlMs]
    );
    return result.rows[0] === undefined ? null : { name, owner, fence: result.rows[0].fence };
  }
  async renew(lease: DistributedLease, ttlMs = 30000): Promise<boolean> {
    z.number().int().min(100).max(300000).parse(ttlMs);
    await this.initialize();
    const result = await this.pool.query(
      `UPDATE distributed_leases SET expires_at=clock_timestamp()+$4*interval '1 millisecond' WHERE name=$1 AND owner=$2 AND fence=$3 AND expires_at>clock_timestamp()`,
      [lease.name, lease.owner, lease.fence, ttlMs]
    );
    return result.rowCount === 1;
  }
  async release(lease: DistributedLease): Promise<boolean> {
    await this.initialize();
    const result = await this.pool.query(
      `UPDATE distributed_leases SET expires_at=clock_timestamp() WHERE name=$1 AND owner=$2 AND fence=$3`,
      [lease.name, lease.owner, lease.fence]
    );
    return result.rowCount === 1;
  }
  async withFence<T>(lease: DistributedLease, work: (db: PoolClient) => Promise<T>): Promise<T> {
    await this.initialize();
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SET LOCAL statement_timeout='10s'`);
      const locked = await db.query(
        `SELECT 1 FROM distributed_leases WHERE name=$1 AND owner=$2 AND fence=$3 AND expires_at>clock_timestamp() FOR UPDATE`,
        [lease.name, lease.owner, lease.fence]
      );
      if (locked.rowCount !== 1) throw new LeaseLostError();
      const value = await work(db);
      const valid = await db.query(
        `SELECT 1 FROM distributed_leases WHERE name=$1 AND owner=$2 AND fence=$3 AND expires_at>clock_timestamp()`,
        [lease.name, lease.owner, lease.fence]
      );
      if (valid.rowCount !== 1) throw new LeaseLostError();
      await db.query('COMMIT');
      return value;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
}
