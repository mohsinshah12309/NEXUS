import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import {
  PostgresEventStore,
  PostgresEventOutbox,
  PostgresEventProjection,
  type DomainEvent,
} from '@nexus/shared';

import { relayEventBatch } from '../../apps/worker/src/event-relay';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'rolls back state and events together, recovers expired leases and deduplicates a crash after consumer commit',
  async () => {
    const schema = 'outbox_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 4 });
    const org = randomUUID(),
      id = randomUUID();
    const created: DomainEvent = {
      schemaVersion: 1,
      eventId: randomUUID(),
      organizationId: org,
      aggregateType: 'execution',
      aggregateId: id,
      sequence: 1,
      correlationId: id,
      causationId: null,
      occurredAt: '2026-12-15T00:00:00Z',
      producer: 'api',
      payload: {
        type: 'execution.created',
        data: { workflowVersionId: randomUUID(), agentId: null },
      },
    };
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const events = new PostgresEventStore(pool),
        outbox = new PostgresEventOutbox(events),
        projection = new PostgresEventProjection(events);
      await outbox.initialize();
      await pool.query(
        'CREATE TABLE business_state(id uuid PRIMARY KEY);CREATE TABLE consumer_effect(event_id uuid PRIMARY KEY)'
      );
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        await db.query('INSERT INTO business_state VALUES($1)', [id]);
        await outbox.appendInTransaction(db, org, id, 0, [created]);
        await db.query('ROLLBACK');
        expect((await pool.query('SELECT * FROM business_state')).rows).toHaveLength(0);
        expect(await events.read(org, id)).toHaveLength(0);
        expect(await outbox.claim(org)).toHaveLength(0);
        await db.query('BEGIN');
        await db.query('INSERT INTO business_state VALUES($1)', [id]);
        await outbox.appendInTransaction(db, org, id, 0, [created]);
        await db.query('COMMIT');
      } finally {
        db.release();
      }
      const racing = await Promise.all([
        outbox.claim(org),
        new PostgresEventOutbox(new PostgresEventStore(pool)).claim(org),
      ]);
      const original = racing.flat()[0];
      if (original === undefined) throw new Error('Missing lease');
      expect(racing.flat()).toHaveLength(1);
      expect(await outbox.claim(randomUUID())).toHaveLength(0);
      await pool.query(
        "UPDATE domain_event_outbox SET lease_until=now()-interval '1 second' WHERE organization_id=$1",
        [org]
      );
      const retry = (await outbox.claim(org))[0];
      if (retry === undefined) throw new Error('Missing retry');
      expect(retry.token).not.toBe(original.token);
      expect(await outbox.acknowledge(original)).toBe(false);
      await expect(
        outbox.consume(retry, 'test-consumer', async (client, event): Promise<void> => {
          await client.query('INSERT INTO consumer_effect VALUES($1)', [event.eventId]);
          throw new Error('injected consumer crash');
        })
      ).rejects.toThrow('injected');
      expect((await pool.query('SELECT * FROM consumer_effect')).rows).toHaveLength(0);
      expect(
        await outbox.consume(retry, 'test-consumer', async (client, event): Promise<void> => {
          await client.query('INSERT INTO consumer_effect VALUES($1)', [event.eventId]);
        })
      ).toBe(true);
      // Consumer committed, process died before acknowledgment.
      await pool.query(
        "UPDATE domain_event_outbox SET lease_until=now()-interval '1 second' WHERE organization_id=$1",
        [org]
      );
      const resumed = (await outbox.claim(org))[0];
      if (resumed === undefined) throw new Error('Missing resumed lease');
      expect(
        await outbox.consume(resumed, 'test-consumer', async (): Promise<void> => {
          throw new Error('must be deduplicated');
        })
      ).toBe(false);
      expect(await outbox.acknowledge(resumed)).toBe(true);
      expect((await pool.query('SELECT * FROM consumer_effect')).rows).toHaveLength(1);
      const next = randomUUID(),
        batch: DomainEvent[] = [
          { ...created, eventId: randomUUID(), aggregateId: next },
          {
            ...created,
            eventId: randomUUID(),
            aggregateId: next,
            sequence: 2,
            payload: { type: 'execution.status_changed', data: { from: 'pending', to: 'running' } },
          },
          {
            ...created,
            eventId: randomUUID(),
            aggregateId: next,
            sequence: 3,
            payload: {
              type: 'execution.status_changed',
              data: { from: 'running', to: 'completed' },
            },
          },
        ];
      const tx = await pool.connect();
      try {
        await tx.query('BEGIN');
        await outbox.appendInTransaction(tx, org, next, 0, batch);
        await tx.query('COMMIT');
      } finally {
        tx.release();
      }
      expect(await relayEventBatch(outbox, projection)).toBe(3);
      expect(await relayEventBatch(outbox, projection)).toBe(0);
      expect(await projection.read(org, next)).toMatchObject({
        state: { status: 'completed', version: 3 },
        lag: 0,
      });
      expect(await outbox.pendingOrganizations()).toEqual([]);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
