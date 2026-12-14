import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { PostgresRateLimiter, type RateLimitDecision } from '@nexus/shared';
function assertWindows(results: RateLimitDecision[], limit: number): void {
  const windows = new Map<number, RateLimitDecision[]>();
  for (const item of results)
    windows.set(item.resetAtMs, [...(windows.get(item.resetAtMs) ?? []), item]);
  for (const group of windows.values())
    expect(group.filter((item) => item.allowed)).toHaveLength(Math.min(group.length, limit));
}
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'shares tenant and principal limits across replicas using the database clock',
  async () => {
    const schema = 'rate_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 4 });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const org = randomUUID(),
        replicas = [
          new PostgresRateLimiter(pool, 10, 100, 3600000),
          new PostgresRateLimiter(pool, 10, 100, 3600000),
        ];
      const results = await Promise.all(
        Array.from({ length: 30 }, (_, i) => {
          const limiter = replicas[i % 2];
          if (limiter === undefined) throw new Error('Missing replica');
          return limiter.consume(org, 'user:' + i);
        })
      );
      assertWindows(results, 10);
      expect(results.some((item) => !item.allowed)).toBe(true);
      const principalOrg = randomUUID(),
        a = new PostgresRateLimiter(pool, 1000, 3, 3600000),
        b = new PostgresRateLimiter(pool, 1000, 3, 3600000);
      const principal = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          (i % 2 === 0 ? a : b).consume(principalOrg, 'user:one')
        )
      );
      assertWindows(principal, 3);
      expect((await b.consume(principalOrg, 'user:two')).allowed).toBe(true);
      expect((await a.consume(randomUUID(), 'user:one')).allowed).toBe(true);
      for (const denied of results.filter((item) => !item.allowed)) {
        expect(denied.remaining).toBe(0);
        expect(denied.retryAfterSeconds).toBeGreaterThan(0);
      }
      await pool.query(
        "INSERT INTO request_rate_buckets VALUES($1,'expired',-1,1,now()-interval '1 hour')",
        [org]
      );
      await a.consume(randomUUID(), 'cleanup');
      expect(
        (await pool.query("SELECT 1 FROM request_rate_buckets WHERE principal='expired'")).rows
      ).toHaveLength(0);
      await expect(a.consume(org, 'x'.repeat(201))).rejects.toThrow();
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
