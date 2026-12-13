import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { type DomainEvent, PostgresEventStore, replayExecutionEvents } from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'appends immutable tenant events with optimistic concurrency, exact retry and deterministic replay',
  async () => {
    const schema = 'events_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString }),
      pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    const org = randomUUID(),
      id = randomUUID(),
      correlationId = randomUUID();
    const event = (sequence: number, payload: DomainEvent['payload']): DomainEvent => ({
      schemaVersion: 1,
      eventId: randomUUID(),
      organizationId: org,
      aggregateType: 'execution',
      aggregateId: id,
      sequence,
      correlationId,
      causationId: null,
      occurredAt: '2026-12-14T00:00:00Z',
      producer: 'api',
      payload,
    });
    const created = event(1, {
      type: 'execution.created',
      data: { workflowVersionId: randomUUID(), agentId: null },
    });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const store = new PostgresEventStore(pool);
      await Promise.all(Array.from({ length: 8 }, () => new PostgresEventStore(pool).initialize()));
      expect(await store.append(org, id, 0, [created])).toMatchObject({
        version: 1,
        status: 'pending',
      });
      expect(await store.read(randomUUID(), id)).toEqual([]);
      await expect(store.append(randomUUID(), id, 0, [created])).rejects.toThrow('tenant');
      const race = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          new PostgresEventStore(pool).append(org, id, 1, [
            event(2, {
              type: 'execution.status_changed',
              data: { from: 'pending', to: 'running' },
            }),
          ])
        )
      );
      expect(race.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
      expect(race.filter((item) => item.status === 'rejected')).toHaveLength(7);
      const completed = event(3, {
        type: 'execution.status_changed',
        data: { from: 'running', to: 'completed' },
      });
      const state = await store.append(org, id, 2, [completed]);
      expect(state).toMatchObject({ status: 'completed', version: 3 });
      expect(await new PostgresEventStore(pool).append(org, id, 0, [created])).toEqual(state);
      expect(replayExecutionEvents(org, id, await store.read(org, id))).toEqual(state);
      await expect(
        store.append(org, id, 3, [
          event(4, {
            type: 'execution.status_changed',
            data: { from: 'completed', to: 'running' },
          }),
        ])
      ).rejects.toThrow('transition');
      expect(await store.read(org, id)).toHaveLength(3);
      await expect(pool.query('UPDATE domain_events SET digest=$1', ['bad'])).rejects.toThrow(
        'append-only'
      );
      await expect(pool.query('DELETE FROM domain_events')).rejects.toThrow('append-only');
      await expect(pool.query('TRUNCATE domain_events')).rejects.toThrow('append-only');
      await expect(store.append(org, id, 0, [{ ...created, producer: 'worker' }])).rejects.toThrow(
        'version conflict'
      );
      const db = await pool.connect();
      try {
        await db.query('BEGIN');
        const other = randomUUID();
        await store.appendInTransaction(db, org, other, 0, [
          { ...created, eventId: randomUUID(), aggregateId: other },
        ]);
        await db.query('ROLLBACK');
        expect(await store.read(org, other)).toEqual([]);
      } finally {
        db.release();
      }
      const events = await store.read(org, id);
      expect(() => replayExecutionEvents(org, id, [events[0], events[2]])).toThrow('sequence');
      expect(() => replayExecutionEvents(org, randomUUID(), events)).toThrow('identity');
      const foreign = randomUUID();
      await store.append(foreign, id, 0, [{ ...created, organizationId: foreign }]);
      expect(await store.read(org, id)).toHaveLength(3);
      expect(await store.read(foreign, id)).toHaveLength(1);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
