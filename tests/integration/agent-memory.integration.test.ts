import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import {
  PostgresKnowledgeStore,
  AgentMemoryInputSchema,
} from '../../packages/shared/src/knowledge';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'requires explicit consent and provenance, isolates agents, expires and forgets memory',
  async () => {
    const schema = 'memory_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(
        'CREATE TABLE executions (id uuid,organization_id text,agent_id uuid,deleted_at timestamptz)'
      );
      const agentId = randomUUID(),
        executionId = randomUUID();
      await pool.query('INSERT INTO executions VALUES ($1,$2,$3,NULL)', [
        executionId,
        'org',
        agentId,
      ]);
      const store = new PostgresKnowledgeStore(pool),
        input = {
          consent: true,
          agentId,
          executionId,
          content: 'database timeout caused by pool exhaustion',
          resources: ['api'],
          retentionSeconds: 60,
        };
      expect(AgentMemoryInputSchema.safeParse({ ...input, consent: false }).success).toBe(false);
      expect(
        AgentMemoryInputSchema.safeParse({ ...input, retentionSeconds: 2592001 }).success
      ).toBe(false);
      await expect(store.remember('other', 'actor', input)).rejects.toThrow('source execution');
      const memory = await store.remember('org', 'actor', input);
      expect(memory.memory).toMatchObject({ agentId, executionId, consentedBy: 'actor' });
      expect(
        await store.search('org', 'database timeout', async () => ['api'], 5, agentId)
      ).toHaveLength(1);
      expect(
        await store.search('org', 'database timeout', async () => ['api'], 5, randomUUID())
      ).toEqual([]);
      expect(await store.search('org', 'database timeout', async () => ['api'])).toEqual([]);
      await expect(
        store.ingest('org', {
          id: memory.id,
          expectedVersion: 1,
          title: 'bypass',
          source: 'none',
          content: 'permanent',
          resources: ['api'],
        })
      ).rejects.toThrow('conflict');
      await pool.query(
        `UPDATE knowledge_documents SET record=jsonb_set(record,'{memory,expiresAt}',to_jsonb('2000-01-01T00:00:00Z'::text)) WHERE id=$1`,
        [memory.id]
      );
      expect(
        await store.search('org', 'database timeout', async () => ['api'], 5, agentId)
      ).toEqual([]);
      expect(await store.get('org', memory.id)).toBeUndefined();
      expect((await pool.query('SELECT id FROM knowledge_documents')).rows).toHaveLength(0);
      const second = await store.remember('org', 'actor', input);
      await store.delete('org', second.id, 1);
      expect(
        await store.search('org', 'database timeout', async () => ['api'], 5, agentId)
      ).toEqual([]);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
