import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import {
  PostgresApiKeysStore,
  type ApiKeyRecord,
} from '../../apps/api/src/modules/auth/api-keys.service';

it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'atomically rotates once across replicas and persists revocation with audit events',
  async () => {
    const schema = `phase87_${randomUUID().replaceAll('-', '')}`;
    const connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const a = new PostgresApiKeysStore(pool),
        b = new PostgresApiKeysStore(pool),
        now = Date.now();
      const old: ApiKeyRecord = {
        id: randomUUID(),
        organizationId: randomUUID(),
        userId: randomUUID(),
        name: 'fixture',
        scopes: ['executions:read'],
        hash: 'hash-old',
        createdAt: now,
        expiresAt: now + 3600000,
      };
      await a.insert(old);
      expect(await b.find(old.hash)).toEqual(old);
      const next = { ...old, id: randomUUID(), hash: 'hash-new' };
      const outcomes = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          (i % 2 === 0 ? a : b).change(old.organizationId, old.id, old.userId, now, 60000, {
            ...next,
            id: randomUUID(),
            hash: 'hash-new-' + i,
          })
        )
      );
      expect(outcomes.filter(Boolean)).toHaveLength(1);
      const records = await a.list(old.organizationId);
      expect(records).toHaveLength(2);
      expect(await b.find(old.hash)).toMatchObject({
        expiresAt: now + 60000,
        events: [{ action: 'rotated', at: now, actor: old.userId }],
      });
      expect(await b.change(randomUUID(), old.id, old.userId, now, 0)).toBe(false);
      expect(await b.change(old.organizationId, old.id, old.userId, now, 0)).toBe(true);
      expect(await a.find(old.hash)).toMatchObject({ revokedAt: now });
      expect(await a.change(old.organizationId, old.id, old.userId, now, 0)).toBe(false);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
