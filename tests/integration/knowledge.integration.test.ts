import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { PostgresKnowledgeStore } from '../../packages/shared/src/knowledge';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'atomically replaces versioned chunks, isolates tenants and deletes all document material',
  async () => {
    const schema = 'knowledge_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const store = new PostgresKnowledgeStore(pool);
      const input = {
        id: 'guide',
        expectedVersion: 0,
        title: 'Guide',
        source: 'git/rev1',
        content: 'connection pool exhausted',
        resources: ['api'],
      };
      const first = await store.ingest('org', input);
      expect(await store.get('other', 'guide')).toBeUndefined();
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          store.ingest('org', {
            ...input,
            expectedVersion: 1,
            content: 'replacement evidence',
            source: 'git/rev2',
          })
        )
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const next = await store.get('org', 'guide');
      expect(next?.version).toBe(2);
      expect(JSON.stringify(next)).not.toContain(first.chunks[0]?.id);
      await expect(store.delete('other', 'guide', 2)).rejects.toThrow('conflict');
      await expect(store.delete('org', 'guide', 1)).rejects.toThrow('conflict');
      await store.delete('org', 'guide', 2);
      expect(await store.get('org', 'guide')).toBeUndefined();
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
