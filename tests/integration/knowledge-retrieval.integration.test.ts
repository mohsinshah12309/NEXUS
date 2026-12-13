import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it, vi } from 'vitest';

import { PostgresKnowledgeStore } from '../../packages/shared/src/knowledge';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'filters tenant and ACL before ranking and rechecks revoked grants and changed document ACLs',
  async () => {
    const schema = 'retrieval_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const store = new PostgresKnowledgeStore(pool),
        input = {
          id: 'guide',
          expectedVersion: 0,
          title: 'Guide',
          source: 'git/rev1',
          content: 'database connection pool timeout',
          resources: ['api'],
        };
      await store.ingest('org', input);
      await store.ingest('other', { ...input, title: 'Other secret' });
      await store.ingest('org', {
        ...input,
        id: 'private',
        resources: ['payroll'],
        title: 'Payroll secret',
      });
      const matches = await store.search('org', 'database connection', async () => ['api']);
      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({ documentId: 'guide', version: 1 });
      expect(JSON.stringify(matches)).not.toContain('secret');
      const revoked = vi.fn().mockResolvedValueOnce(['api']).mockResolvedValueOnce([]);
      expect(await store.search('org', 'database connection', revoked)).toEqual([]);
      let calls = 0;
      expect(
        await store.search('org', 'database connection', async () => {
          calls++;
          if (calls === 2)
            await store.ingest('org', { ...input, expectedVersion: 1, resources: ['payroll'] });
          return ['api'];
        })
      ).toEqual([]);
      expect(await store.search('org', 'database connection', async () => [])).toEqual([]);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
