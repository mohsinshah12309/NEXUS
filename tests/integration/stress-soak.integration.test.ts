import { expect, it } from 'vitest';

import { BoundedPostgresPool, DatabaseCapacityError, runLoad } from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_STRESS_TEST'] === '1')(
  'bounds saturation and recovers after a sustained local PostgreSQL pool soak',
  async () => {
    const pool = new BoundedPostgresPool(
      {
        connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
        max: 2,
        connectionTimeoutMillis: 2000,
      },
      4
    );
    let peakWaiting = 0,
      peakConnections = 0,
      peakRss = process.memoryUsage().rss;
    const operation = async (): Promise<number> => {
      try {
        const acquiring = pool.connect();
        peakWaiting = Math.max(peakWaiting, pool.waitingCount);
        peakConnections = Math.max(peakConnections, pool.totalCount);
        const client = await acquiring;
        try {
          await client.query('SELECT pg_sleep(0.01)');
          return 200;
        } finally {
          client.release();
        }
      } catch (error) {
        if (error instanceof DatabaseCapacityError) return 503;
        throw error;
      }
    };
    try {
      await pool.query('SELECT 1');
      const ramp = [];
      for (const concurrency of [1, 2, 8, 32]) ramp.push(await runLoad(operation, 64, concurrency));
      expect(ramp[0]?.errors).toBe(0);
      expect(ramp.at(-1)?.statuses['503']).toBeGreaterThan(0);
      const baselineRss = process.memoryUsage().rss,
        started = performance.now();
      let rounds = 0,
        accepted = 0,
        rejected = 0;
      while (performance.now() - started < 30000) {
        const report = await runLoad(operation, 32, 8);
        accepted += report.statuses['200'] ?? 0;
        rejected += report.statuses['503'] ?? 0;
        expect(report.statuses['0'] ?? 0).toBe(0);
        expect(pool.waitingCount).toBe(0);
        peakRss = Math.max(peakRss, process.memoryUsage().rss);
        rounds++;
      }
      const recoveryStarted = performance.now();
      expect((await pool.query('SELECT 1 AS ok')).rows[0].ok).toBe(1);
      const recoveryMs = performance.now() - recoveryStarted;
      expect(peakWaiting).toBeLessThanOrEqual(4);
      expect(peakConnections).toBeLessThanOrEqual(2);
      expect(pool.waitingCount).toBe(0);
      expect(recoveryMs).toBeLessThan(5000);
      process.stdout.write(
        'Local stress/soak measurements ' +
          JSON.stringify({
            ramp,
            soak: {
              durationMs: performance.now() - started,
              rounds,
              accepted,
              rejected,
              baselineRss,
              peakRss,
              finalRss: process.memoryUsage().rss,
            },
            peakWaiting,
            peakConnections,
            recoveryMs,
          }) +
          '\n'
      );
    } finally {
      await pool.end();
    }
  },
  90000
);
