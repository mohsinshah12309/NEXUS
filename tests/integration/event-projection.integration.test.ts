import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { PostgresEventStore, PostgresEventProjection, type DomainEvent } from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'rebuilds tenant projections idempotently with measured lag and a two-connection pool',
  async () => {
    const schema = 'projection_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 2 });
    const org = randomUUID(),
      id = randomUUID();
    const created: DomainEvent = {
      schemaVersion: 1,
      eventId: randomUUID(),
      organizationId: org,
      aggregateType: 'execution',
      aggregateId: id,
      sequence: 1,
      correlationId: randomUUID(),
      causationId: null,
      occurredAt: '2026-12-14T00:00:00Z',
      producer: 'api',
      payload: {
        type: 'execution.created',
        data: { workflowVersionId: randomUUID(), agentId: null },
      },
    };
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const events = new PostgresEventStore(pool),
        projection = new PostgresEventProjection(events);
      await events.append(org, id, 0, [created]);
      expect(await projection.read(org, id)).toMatchObject({
        state: null,
        sourceVersion: 1,
        lag: 1,
      });
      const first = await projection.rebuild(org, id);
      expect(first).toMatchObject({ state: { status: 'pending', version: 1 }, lag: 0 });
      await events.append(org, id, 1, [
        {
          ...created,
          eventId: randomUUID(),
          sequence: 2,
          payload: { type: 'execution.status_changed', data: { from: 'pending', to: 'running' } },
        },
      ]);
      expect(await projection.read(org, id)).toMatchObject({
        state: { version: 1 },
        sourceVersion: 2,
        lag: 1,
      });
      const rebuilt = await Promise.all(
        Array.from({ length: 8 }, () =>
          new PostgresEventProjection(new PostgresEventStore(pool)).rebuild(org, id)
        )
      );
      for (const view of rebuilt)
        expect(view).toMatchObject({
          state: { status: 'running', version: 2 },
          sourceVersion: 2,
          lag: 0,
        });
      expect(await projection.rebuild(randomUUID(), id)).toMatchObject({
        state: null,
        sourceVersion: 0,
        lag: 0,
      });
      await pool.query(
        'DELETE FROM execution_event_views WHERE organization_id=$1 AND execution_id=$2',
        [org, id]
      );
      expect((await projection.rebuild(org, id)).state).toEqual(rebuilt[0]?.state);
      // A malformed source cannot replace an already valid read model.
      await pool.query(
        'INSERT INTO domain_events (organization_id,aggregate_id,sequence,event_id,record,digest) VALUES ($1,$2,4,$3,$4,$5)',
        [org, id, randomUUID(), JSON.stringify({ ...created, sequence: 4 }), 'invalid']
      );
      await expect(projection.rebuild(org, id)).rejects.toThrow('digest');
      expect((await projection.read(org, id)).state).toEqual(rebuilt[0]?.state);
      expect((await projection.read(org, id)).lag).toBe(2);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
