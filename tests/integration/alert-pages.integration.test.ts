import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { it, expect } from 'vitest';

import { PostgresAlertStore } from '../../packages/shared/src/alerts';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'indexes tenant pages and preserves timestamp ties',
  async () => {
    const schema = 'p131_' + randomUUID().replaceAll('-', ''),
      org = randomUUID(),
      other = randomUUID();
    const pool = new Pool({
      connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
      options: '-c search_path=' + schema,
    });
    try {
      await pool.query('CREATE SCHEMA ' + schema);
      const store = new PostgresAlertStore(pool);
      await store.initialize();
      await pool.query(
        "INSERT INTO reliability_alerts(id,organization_id,kind,hour) SELECT gen_random_uuid(),$1,'availability',now()+n*interval '1 hour' FROM generate_series(1,10000) n",
        [org]
      );
      await store.enqueue(other, 'latency');
      await pool.query('ANALYZE reliability_alerts');
      const explain = async (): Promise<number> => {
        const r = await pool.query(
          'EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT id,organization_id,kind,status,attempts,created_at FROM reliability_alerts WHERE organization_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100',
          [org]
        );
        const plan = r.rows[0]['QUERY PLAN'][0];
        console.log(
          plan.Plan['Total Cost'],
          plan['Execution Time'],
          plan.Plan['Shared Hit Blocks']
        );
        return plan.Plan['Total Cost'];
      };
      const indexed = await explain();
      const a = await store.list(org, undefined, 20),
        b = await store.list(org, a[19]!.id, 20);
      expect([...a, ...b].map((x) => x.id)).toEqual(
        (await store.list(org, undefined, 40)).map((x) => x.id)
      );
      expect(await store.list(other, a[0]!.id)).toEqual([]);
      await expect(store.list(org, 'bad')).rejects.toThrow();
      await pool.query('DROP INDEX ' + schema + '.alerts_recent');
      expect(await explain()).toBeGreaterThan(indexed);
    } finally {
      await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await pool.end();
    }
  },
  30000
);
