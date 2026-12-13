import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

import { type DomainEvent, parseDomainEvent, domainEventDigest } from './domain-events';
import { type ExecutionStatus, canTransitionExecutionStatus } from './types/execution';
export interface ExecutionEventState {
  readonly organizationId: string;
  readonly executionId: string;
  readonly version: number;
  readonly status: ExecutionStatus;
  readonly workflowVersionId: string;
  readonly agentId: string | null;
  readonly completedSteps: Readonly<Record<string, string>>;
}
export function replayExecutionEvents(
  organizationId: string,
  executionId: string,
  raw: readonly unknown[]
): ExecutionEventState | undefined {
  let state: ExecutionEventState | undefined;
  for (const item of raw) {
    const event = parseDomainEvent(item, organizationId);
    if (event.aggregateId !== executionId || event.sequence !== (state?.version ?? 0) + 1)
      throw new Error('Event stream identity or sequence mismatch');
    const { payload } = event;
    if (payload.type === 'execution.created') {
      if (state !== undefined) throw new Error('Execution already created');
      state = {
        organizationId,
        executionId,
        version: event.sequence,
        status: 'pending',
        workflowVersionId: payload.data.workflowVersionId,
        agentId: payload.data.agentId,
        completedSteps: {},
      };
    } else {
      if (state === undefined) throw new Error('Execution creation event required');
      if (payload.type === 'execution.status_changed') {
        if (
          state.status !== payload.data.from ||
          !canTransitionExecutionStatus(state.status, payload.data.to)
        )
          throw new Error('Invalid execution event transition');
        state = { ...state, version: event.sequence, status: payload.data.to };
      } else {
        if (state.status !== 'running' || state.completedSteps[payload.data.stepName] !== undefined)
          throw new Error('Step completion is not admissible');
        state = {
          ...state,
          version: event.sequence,
          completedSteps: {
            ...state.completedSteps,
            [payload.data.stepName]: payload.data.resultSha256,
          },
        };
      }
    }
  }
  return state;
}
export class EventVersionConflict extends Error {
  constructor() {
    super('Event stream version conflict');
  }
}
export class PostgresEventStore {
  private ready: Promise<void> | undefined;
  constructor(readonly pool: Pool) {}
  async initialize(): Promise<void> {
    this.ready ??= (async (): Promise<void> => {
      const db = await this.pool.connect();
      try {
        await db.query('BEGIN');
        await db.query("SELECT pg_advisory_xact_lock(hashtext('nexus-event-schema'))");
        await db.query(
          `CREATE TABLE IF NOT EXISTS domain_events (organization_id uuid NOT NULL,aggregate_id uuid NOT NULL,sequence integer NOT NULL CHECK(sequence>0),event_id uuid NOT NULL,record jsonb NOT NULL,digest text NOT NULL,recorded_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,aggregate_id,sequence),UNIQUE(organization_id,event_id))`
        );
        await db.query(
          `CREATE OR REPLACE FUNCTION reject_domain_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $fn$ BEGIN RAISE EXCEPTION 'Domain events are append-only'; END $fn$`
        );
        await db.query(
          `DO $body$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='domain_events'::regclass AND tgname='domain_events_immutable') THEN CREATE TRIGGER domain_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON domain_events FOR EACH STATEMENT EXECUTE FUNCTION reject_domain_event_mutation(); END IF; END $body$`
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
  async read(organizationId: string, aggregateId: string): Promise<DomainEvent[]> {
    z.string().uuid().parse(organizationId);
    z.string().uuid().parse(aggregateId);
    await this.initialize();
    return this.readWith(this.pool, organizationId, aggregateId);
  }
  private async readWith(
    db: Pick<PoolClient, 'query'>,
    organizationId: string,
    aggregateId: string
  ): Promise<DomainEvent[]> {
    const result = await db.query<{ record: unknown; digest: string }>(
      'SELECT record,digest FROM domain_events WHERE organization_id=$1 AND aggregate_id=$2 ORDER BY sequence LIMIT 10001',
      [organizationId, aggregateId]
    );
    if (result.rows.length > 10000) throw new Error('Event stream exceeds replay bound');
    return result.rows.map((row) => {
      const event = parseDomainEvent(row.record, organizationId);
      if (domainEventDigest(event) !== row.digest) throw new Error('Event digest mismatch');
      return event;
    });
  }
  async append(
    organizationId: string,
    aggregateId: string,
    expectedVersion: number,
    raw: readonly unknown[]
  ): Promise<ExecutionEventState> {
    await this.initialize();
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const state = await this.appendInTransaction(
        db,
        organizationId,
        aggregateId,
        expectedVersion,
        raw
      );
      await db.query('COMMIT');
      return state;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
  /** Caller owns transaction and must initialize first. Used by the transactional outbox. */
  async appendInTransaction(
    db: PoolClient,
    organizationId: string,
    aggregateId: string,
    expectedVersion: number,
    raw: readonly unknown[]
  ): Promise<ExecutionEventState> {
    z.string().uuid().parse(aggregateId);
    z.number().int().min(0).max(10000).parse(expectedVersion);
    if (raw.length < 1 || raw.length > 100)
      throw new Error('Event batch must contain 1 to 100 events');
    const events = raw.map((item) => parseDomainEvent(item, organizationId));
    if (
      events.some(
        (event, index) =>
          event.aggregateId !== aggregateId || event.sequence !== expectedVersion + index + 1
      )
    )
      throw new EventVersionConflict();
    if (new Set(events.map((event) => event.eventId)).size !== events.length)
      throw new Error('Duplicate event identity in batch');
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [
      organizationId,
      aggregateId,
    ]);
    const existing = await this.readWith(db, organizationId, aggregateId);
    if (
      events.every((event) =>
        existing.some(
          (old) =>
            old.eventId === event.eventId && domainEventDigest(old) === domainEventDigest(event)
        )
      )
    ) {
      const state = replayExecutionEvents(organizationId, aggregateId, existing);
      if (state === undefined) throw new Error('Missing replay state');
      return state;
    }
    if (existing.length !== expectedVersion || existing.length + events.length > 10000)
      throw new EventVersionConflict();
    const state = replayExecutionEvents(organizationId, aggregateId, [...existing, ...events]);
    if (state === undefined) throw new Error('Missing replay state');
    for (const event of events)
      await db.query(
        'INSERT INTO domain_events (organization_id,aggregate_id,sequence,event_id,record,digest) VALUES ($1,$2,$3,$4,$5::jsonb,$6)',
        [
          organizationId,
          aggregateId,
          event.sequence,
          event.eventId,
          JSON.stringify(event),
          domainEventDigest(event),
        ]
      );
    return state;
  }
}
