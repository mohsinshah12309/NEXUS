import type { Pool } from 'pg';
import { z } from 'zod';
export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAtMs: number;
  readonly retryAfterSeconds: number;
}
export class PostgresRateLimiter {
  private ready: Promise<void> | undefined;
  constructor(
    private readonly pool: Pool,
    private readonly tenantLimit = 100,
    private readonly principalLimit = 60,
    private readonly windowMs = 60000
  ) {
    for (const limit of [tenantLimit, principalLimit])
      z.number().int().min(1).max(100000).parse(limit);
    z.number().int().min(1000).max(3600000).parse(windowMs);
  }
  private async initialize(): Promise<void> {
    this.ready ??= (async (): Promise<void> => {
      const db = await this.pool.connect();
      try {
        await db.query('BEGIN');
        await db.query("SELECT pg_advisory_xact_lock(hashtext('nexus-rate-schema'))");
        await db.query(
          `CREATE TABLE IF NOT EXISTS request_rate_buckets(organization_id text NOT NULL,principal text NOT NULL,bucket bigint NOT NULL,count integer NOT NULL,expires_at timestamptz NOT NULL,PRIMARY KEY(organization_id,principal,bucket));CREATE INDEX IF NOT EXISTS request_rate_expiry ON request_rate_buckets(expires_at)`
        );
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally {
        db.release();
      }
    })().catch((error: unknown) => {
      this.ready = undefined;
      throw error;
    });
    await this.ready;
  }
  async consume(organizationId: string, principal: string): Promise<RateLimitDecision> {
    z.string().uuid().parse(organizationId);
    z.string().min(1).max(200).parse(principal);
    await this.initialize();
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT pg_advisory_xact_lock(hashtext('nexus-rate'),hashtext($1))", [
        organizationId,
      ]);
      const clock = await db.query<{ bucket: string; now_ms: string }>(
        'SELECT floor(extract(epoch FROM clock_timestamp())*1000/$1)::bigint AS bucket,floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms',
        [this.windowMs]
      );
      const time = clock.rows[0];
      if (time === undefined) throw new Error('Rate limit clock unavailable');
      const bucket = Number(time.bucket),
        resetAtMs = (bucket + 1) * this.windowMs;
      let remaining = Number.MAX_SAFE_INTEGER,
        allowed = true,
        limit = this.tenantLimit;
      for (const [key, maximum] of [
        ['tenant', this.tenantLimit],
        ['principal:' + principal, this.principalLimit],
      ] as const) {
        const result = await db.query<{ count: number }>(
          `INSERT INTO request_rate_buckets(organization_id,principal,bucket,count,expires_at) VALUES($1,$2,$3,1,to_timestamp($4/1000.0)) ON CONFLICT(organization_id,principal,bucket) DO UPDATE SET count=LEAST(request_rate_buckets.count+1,$5+1) RETURNING count`,
          [organizationId, key, bucket, resetAtMs, maximum]
        );
        const count = result.rows[0]?.count;
        if (count === undefined) throw new Error('Rate limit update unavailable');
        if (maximum - count < remaining) {
          remaining = Math.max(0, maximum - count);
          limit = maximum;
        }
        if (count > maximum) allowed = false;
      }
      await db.query(
        `WITH expired AS(SELECT ctid FROM request_rate_buckets WHERE expires_at<=now() ORDER BY expires_at FOR UPDATE SKIP LOCKED LIMIT 100) DELETE FROM request_rate_buckets WHERE ctid IN(SELECT ctid FROM expired)`
      );
      await db.query('COMMIT');
      return {
        allowed,
        limit,
        remaining,
        resetAtMs,
        retryAfterSeconds: Math.max(1, Math.ceil((resetAtMs - Number(time.now_ms)) / 1000)),
      };
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
}
