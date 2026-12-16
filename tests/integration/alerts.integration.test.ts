import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it, vi } from 'vitest';

import { PostgresAlertStore, PostgresSloStore } from '@nexus/shared';

import { alertSender, runReliabilityAlerts } from '../../apps/worker/src/alerts';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'deduplicates alerts, bounds retries and exposes tenant-safe failure state',
  async () => {
    const schema = 'alerts_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
      admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` }),
      org = randomUUID();
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const store = new PostgresAlertStore(pool);
      await Promise.all(Array.from({ length: 8 }, () => store.enqueue(org, 'availability')));
      expect(await store.list(org)).toHaveLength(1);
      expect(await store.list(randomUUID())).toHaveLength(0);
      const fail = vi.fn().mockRejectedValue(new Error('down'));
      for (let i = 0; i < 5; i++) {
        await store.deliver(fail);
        await pool.query(
          "UPDATE reliability_alerts SET next_attempt=clock_timestamp()-interval '1 second'"
        );
      }
      expect((await store.list(org))[0]).toMatchObject({ status: 'failed', attempts: 5 });
      await store.deliver(fail);
      expect(fail).toHaveBeenCalledTimes(5);
      const dead = (await store.list(org))[0]?.id ?? '';
      expect(await store.redrive(randomUUID(), dead)).toBe(false);
      expect(await store.redrive(org, dead)).toBe(true);
      expect(await store.redrive(org, dead)).toBe(false);
      expect(await store.deliver(alertSender())).toBe(1);
      await store.enqueue(org, 'latency');
      expect(await store.deliver(alertSender())).toBe(1);
      expect((await store.list(org)).some((item) => item.status === 'inbox')).toBe(true);
      await store.enqueue(org, 'recovery');
      await pool.query(
        "UPDATE reliability_alerts SET attempts=5,lease=$1,lease_until=clock_timestamp()-interval '1 second' WHERE kind='recovery'",
        [randomUUID()]
      );
      await store.deliver(fail);
      expect((await store.list(org)).find((item) => item.kind === 'recovery')).toMatchObject({
        status: 'failed',
        attempts: 5,
      });
      expect(fail).toHaveBeenCalledTimes(5);

      await pool.query(
        'CREATE TABLE executions(id uuid,organization_id uuid,started_at timestamptz);CREATE TABLE execution_steps(execution_id uuid,organization_id uuid,step_name text,status text,output jsonb,created_at timestamptz)'
      );
      const noisy = randomUUID(),
        slo = new PostgresSloStore(pool);
      await Promise.all(Array.from({ length: 120 }, () => slo.recordHttp(noisy, 503, 2000)));
      await runReliabilityAlerts(pool);
      expect(await store.list(noisy)).toHaveLength(2);
      expect((await store.list(noisy)).every((item) => item.status === 'inbox')).toBe(true);
      await store.enqueue(randomUUID(), 'recovery');
      const send = vi.fn().mockResolvedValue('inbox');
      await Promise.all([store.deliver(send), new PostgresAlertStore(pool).deliver(send)]);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }
);
