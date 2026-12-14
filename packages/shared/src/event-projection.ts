import type { PoolClient } from 'pg';
import { z } from 'zod';

import {
  replayExecutionEvents,
  type PostgresEventStore,
  type ExecutionEventState,
} from './event-store';
import { EXECUTION_STATUS_VALUES } from './types/execution';
const State = z
  .object({
    organizationId: z.string().uuid(),
    executionId: z.string().uuid(),
    version: z.number().int().positive(),
    status: z.enum(EXECUTION_STATUS_VALUES),
    workflowVersionId: z.string().uuid(),
    agentId: z.string().uuid().nullable(),
    completedSteps: z.record(z.string().regex(/^[a-f0-9]{64}$/)),
  })
  .strict();
export interface EventProjectionView {
  readonly state: ExecutionEventState | null;
  readonly sourceVersion: number;
  readonly lag: number;
  readonly updatedAt: string | null;
}
export class PostgresEventProjection {
  private ready: Promise<void> | undefined;
  constructor(private readonly events: PostgresEventStore) {}
  async initialize(): Promise<void> {
    await this.events.initialize();
    this.ready ??= (async (): Promise<void> => {
      const db = await this.events.pool.connect();
      try {
        await db.query('BEGIN');
        await db.query("SELECT pg_advisory_xact_lock(hashtext('nexus-projection-schema'))");
        await db.query(
          `CREATE TABLE IF NOT EXISTS execution_event_views(organization_id uuid NOT NULL,execution_id uuid NOT NULL,version integer NOT NULL,state jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organization_id,execution_id))`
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
  async read(organizationId: string, executionId: string): Promise<EventProjectionView> {
    z.string().uuid().parse(organizationId);
    z.string().uuid().parse(executionId);
    await this.initialize();
    const result = await this.events.pool.query<{
      state: unknown;
      version: number | null;
      updated_at: Date | null;
      source_version: number;
    }>(
      `SELECT p.state,p.version,p.updated_at,(SELECT COALESCE(MAX(sequence),0) FROM domain_events WHERE organization_id=$1 AND aggregate_id=$2) AS source_version FROM (VALUES(1)) AS seed(n) LEFT JOIN execution_event_views p ON p.organization_id=$1 AND p.execution_id=$2`,
      [organizationId, executionId]
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error('Projection read unavailable');
    const state = row.state === null ? null : State.parse(row.state);
    if (
      state !== null &&
      (state.organizationId !== organizationId ||
        state.executionId !== executionId ||
        state.version !== row.version ||
        state.version > row.source_version)
    )
      throw new Error('Projection identity or version mismatch');
    return {
      state,
      sourceVersion: row.source_version,
      lag: row.source_version - (state?.version ?? 0),
      updatedAt: row.updated_at?.toISOString() ?? null,
    };
  }
  async rebuildInTransaction(
    db: PoolClient,
    organizationId: string,
    executionId: string
  ): Promise<void> {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [
      organizationId,
      executionId,
    ]);
    const state = replayExecutionEvents(
      organizationId,
      executionId,
      await this.events.readWith(db, organizationId, executionId)
    );
    if (state !== undefined)
      await db.query(
        `INSERT INTO execution_event_views(organization_id,execution_id,version,state) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(organization_id,execution_id) DO UPDATE SET version=EXCLUDED.version,state=EXCLUDED.state,updated_at=now() WHERE execution_event_views.version<=EXCLUDED.version`,
        [organizationId, executionId, state.version, JSON.stringify(state)]
      );
  }
  async rebuild(organizationId: string, executionId: string): Promise<EventProjectionView> {
    z.string().uuid().parse(organizationId);
    z.string().uuid().parse(executionId);
    await this.initialize();
    const db = await this.events.pool.connect();
    try {
      await db.query('BEGIN');
      await this.rebuildInTransaction(db, organizationId, executionId);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
    return this.read(organizationId, executionId);
  }
}
