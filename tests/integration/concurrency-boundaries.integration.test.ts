import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import {
  PostgresQuotaStore,
  PostgresEventStore,
  PostgresEventOutbox,
  type DomainEvent,
} from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'serializes retried quota/event/outbox transactions across independent replica pools',
  async () => {
    const schema = 'race_' + randomUUID().replaceAll('-', ''),
      connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
      admin = new Pool({ connectionString }),
      pools = [
        new Pool({ connectionString, options: `-c search_path=${schema}`, max: 4 }),
        new Pool({ connectionString, options: `-c search_path=${schema}`, max: 4 }),
      ];
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const replicas = pools.map((pool) => ({
        pool,
        quota: new PostgresQuotaStore(pool, () => ({ executions: 1 })),
        outbox: new PostgresEventOutbox(new PostgresEventStore(pool)),
      }));
      await Promise.all(
        replicas.map(async (replica) => {
          await replica.quota.initialize();
          await replica.outbox.initialize();
        })
      );
      const execution = randomUUID(),
        workflow = randomUUID(),
        eventId = randomUUID(),
        tenants = [randomUUID(), randomUUID()];
      const event = (org: string): DomainEvent => ({
        schemaVersion: 1,
        eventId,
        organizationId: org,
        aggregateType: 'execution',
        aggregateId: execution,
        sequence: 1,
        correlationId: execution,
        causationId: null,
        occurredAt: '2026-12-15T00:00:00Z',
        producer: 'api',
        payload: {
          type: 'execution.created',
          data: { workflowVersionId: workflow, agentId: null },
        },
      });
      const invoke = async (index: number, org: string, abort = false): Promise<void> => {
        const replica = replicas[index % 2];
        if (replica === undefined) throw new Error('Missing replica');
        const db = await replica.pool.connect();
        try {
          await db.query('BEGIN');
          await replica.quota.reserveInTransaction(
            db,
            org,
            'execution:' + execution,
            'executions',
            1
          );
          await replica.outbox.appendInTransaction(db, org, execution, 0, [event(org)]);
          if (abort) throw new Error('Injected rollback');
          await db.query('COMMIT');
        } catch (error) {
          await db.query('ROLLBACK');
          throw error;
        } finally {
          db.release();
        }
      };
      await Promise.all(
        tenants.flatMap((org) => Array.from({ length: 32 }, (_, i) => invoke(i, org)))
      );
      const pool = pools[0];
      if (pool === undefined) throw new Error('Missing pool');
      expect((await pool.query('SELECT * FROM domain_events')).rowCount).toBe(2);
      expect((await pool.query('SELECT * FROM domain_event_outbox')).rowCount).toBe(2);
      expect(
        (await pool.query('SELECT used FROM organization_quota_counters')).rows.map(
          (row) => row.used
        )
      ).toEqual(['1', '1']);
      const failed = randomUUID();
      await expect(invoke(0, failed, true)).rejects.toThrow('rollback');
      expect(
        (await pool.query('SELECT * FROM domain_events WHERE organization_id=$1', [failed]))
          .rowCount
      ).toBe(0);
      expect(
        (
          await pool.query(
            'SELECT * FROM organization_quota_reservations WHERE organization_id=$1',
            [failed]
          )
        ).rowCount
      ).toBe(0);
      await invoke(1, failed);
      expect((await pool.query('SELECT * FROM domain_events')).rowCount).toBe(3);
    } finally {
      await Promise.all(pools.map((pool) => pool.end()));
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
