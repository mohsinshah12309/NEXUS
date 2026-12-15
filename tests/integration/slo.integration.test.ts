import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { PostgresSloStore } from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'measures tenant HTTP and independent recovery evidence without inventing healthy empty windows',
  async () => {
    const schema = 'slo_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
      admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` }),
      org = randomUUID(),
      other = randomUUID();
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(
        'CREATE TABLE executions(id uuid,organization_id uuid,started_at timestamptz);CREATE TABLE execution_steps(execution_id uuid,organization_id uuid,step_name text,status text,output jsonb,created_at timestamptz)'
      );
      const store = new PostgresSloStore(pool);
      expect((await store.read(org)).apiAvailability.ratio).toBeNull();
      await Promise.all(
        Array.from({ length: 100 }, (_, i) =>
          store.recordHttp(org, i === 0 ? 503 : 200, i < 10 ? 1500 : 100)
        )
      );
      await store.recordHttp(other, 503, 3000);
      await store.recordHttp(org, 400, 100);
      const id = randomUUID();
      await pool.query("INSERT INTO executions VALUES($1,$2,now()-interval '1 minute');", [
        id,
        org,
      ]);
      await pool.query(
        `INSERT INTO execution_steps VALUES($1,$2,'verifyRecovery','completed','{"recoveryEvidence":{"status":"healthy"}}',now())`,
        [id, org]
      );
      const report = await store.read(org);
      expect(report.apiAvailability).toMatchObject({ samples: 100, good: 99, status: 'breaching' });
      expect(report.apiLatency.good).toBe(90);
      expect(report.recoveryWithinFiveMinutes).toMatchObject({
        samples: 1,
        good: 1,
        status: 'insufficient_data',
      });
      expect((await store.read(other)).apiAvailability.samples).toBe(1);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }
);
