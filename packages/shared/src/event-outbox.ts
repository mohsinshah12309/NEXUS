import { randomUUID } from 'node:crypto';

import type { PoolClient } from 'pg';
import { z } from 'zod';

import { type DomainEvent, parseDomainEvent } from './domain-events';
import type { PostgresEventStore, ExecutionEventState } from './event-store';
export interface EventLease {
  readonly organizationId: string;
  readonly eventId: string;
  readonly token: string;
  readonly event: DomainEvent;
}
export class PostgresEventOutbox {
  private ready: Promise<void> | undefined;
  constructor(readonly events: PostgresEventStore) {}
  async initialize(): Promise<void> {
    await this.events.initialize();
    this.ready ??= (async (): Promise<void> => {
      const db = await this.events.pool.connect();
      try {
        await db.query('BEGIN');
        await db.query("SELECT pg_advisory_xact_lock(hashtext('nexus-outbox-schema'))");
        await db.query(
          `CREATE TABLE IF NOT EXISTS domain_event_outbox(organization_id uuid NOT NULL,event_id uuid NOT NULL,lease_token uuid,lease_until timestamptz,attempts integer NOT NULL DEFAULT 0,delivered_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,event_id),FOREIGN KEY(organization_id,event_id) REFERENCES domain_events(organization_id,event_id));CREATE INDEX IF NOT EXISTS domain_outbox_pending ON domain_event_outbox(organization_id,created_at) WHERE delivered_at IS NULL;CREATE TABLE IF NOT EXISTS domain_event_inbox(consumer text NOT NULL,organization_id uuid NOT NULL,event_id uuid NOT NULL,consumed_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(consumer,organization_id,event_id),FOREIGN KEY(organization_id,event_id) REFERENCES domain_events(organization_id,event_id))`
        );
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      } finally {
        db.release();
      }
    })().catch((error: unknown) => {
      this.ready = undefined;
      throw error;
    });
    await this.ready;
  }
  /** The application row, events and delivery intents share the caller's transaction. */
  async appendInTransaction(
    db: PoolClient,
    org: string,
    id: string,
    version: number,
    events: readonly DomainEvent[]
  ): Promise<ExecutionEventState> {
    const state = await this.events.appendInTransaction(db, org, id, version, events);
    for (const event of events)
      await db.query(
        'INSERT INTO domain_event_outbox(organization_id,event_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [org, event.eventId]
      );
    return state;
  }
  async claim(org: string, limit = 20, leaseSeconds = 30): Promise<EventLease[]> {
    z.string().uuid().parse(org);
    z.number().int().min(1).max(100).parse(limit);
    z.number().int().min(1).max(300).parse(leaseSeconds);
    await this.initialize();
    const token = randomUUID();
    const result = await this.events.pool.query<{ event_id: string; record: unknown }>(
      `WITH chosen AS (SELECT organization_id,event_id FROM domain_event_outbox WHERE organization_id=$1 AND delivered_at IS NULL AND (lease_until IS NULL OR lease_until<=now()) ORDER BY created_at,event_id FOR UPDATE SKIP LOCKED LIMIT $2), claimed AS (UPDATE domain_event_outbox o SET lease_token=$3,lease_until=now()+$4*interval '1 second',attempts=attempts+1 FROM chosen c WHERE o.organization_id=c.organization_id AND o.event_id=c.event_id RETURNING o.organization_id,o.event_id) SELECT c.event_id,e.record FROM claimed c JOIN domain_events e ON e.organization_id=c.organization_id AND e.event_id=c.event_id`,
      [org, limit, token, leaseSeconds]
    );
    return result.rows.map((row) => ({
      organizationId: org,
      eventId: row.event_id,
      token,
      event: parseDomainEvent(row.record, org),
    }));
  }
  async acknowledge(lease: EventLease): Promise<boolean> {
    const result = await this.events.pool.query(
      'UPDATE domain_event_outbox SET delivered_at=now(),lease_token=NULL,lease_until=NULL WHERE organization_id=$1 AND event_id=$2 AND lease_token=$3 AND lease_until>now() AND delivered_at IS NULL RETURNING event_id',
      [lease.organizationId, lease.eventId, lease.token]
    );
    return result.rowCount === 1;
  }
  async consume(
    lease: EventLease,
    consumer: string,
    effect: (db: PoolClient, event: DomainEvent) => Promise<void>
  ): Promise<boolean> {
    z.string()
      .regex(/^[a-z][a-z0-9._-]{0,99}$/)
      .parse(consumer);
    await this.initialize();
    const db = await this.events.pool.connect();
    try {
      await db.query('BEGIN');
      const source = await db.query<{ record: unknown }>(
        'SELECT record FROM domain_events WHERE organization_id=$1 AND event_id=$2',
        [lease.organizationId, lease.eventId]
      );
      if (source.rows[0] === undefined) throw new Error('Outbox event unavailable');
      const event = parseDomainEvent(source.rows[0].record, lease.organizationId);
      const inserted = await db.query(
        'INSERT INTO domain_event_inbox(consumer,organization_id,event_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING event_id',
        [consumer, lease.organizationId, lease.eventId]
      );
      if (inserted.rowCount === 1) await effect(db, event);
      await db.query('COMMIT');
      return inserted.rowCount === 1;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
  async pendingOrganizations(limit = 20): Promise<string[]> {
    z.number().int().min(1).max(100).parse(limit);
    await this.initialize();
    const result = await this.events.pool.query<{ organization_id: string }>(
      'SELECT organization_id FROM domain_event_outbox WHERE delivered_at IS NULL AND (lease_until IS NULL OR lease_until<=now()) GROUP BY organization_id ORDER BY MIN(created_at) LIMIT $1',
      [limit]
    );
    return result.rows.map((row) => row.organization_id);
  }
}
