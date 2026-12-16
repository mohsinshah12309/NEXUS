import { randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { z } from 'zod';
export interface ReliabilityAlert {
  readonly id: string;
  readonly organizationId: string;
  readonly kind: 'availability' | 'latency' | 'recovery';
  readonly status: string;
  readonly attempts: number;
  readonly createdAt: string;
}
export class PostgresAlertStore {
  private ready: Promise<void> | undefined;
  constructor(private readonly pool: Pool) {}
  async initialize(): Promise<void> {
    this.ready ??= this.pool
      .query(
        `DO $$ BEGIN PERFORM pg_advisory_xact_lock(hashtext('nexus-alert-schema')); END $$; CREATE TABLE IF NOT EXISTS reliability_alerts(id uuid PRIMARY KEY,organization_id uuid NOT NULL,kind text NOT NULL,hour timestamptz NOT NULL,status text NOT NULL DEFAULT 'pending',attempts integer NOT NULL DEFAULT 0,next_attempt timestamptz NOT NULL DEFAULT now(),lease uuid,lease_until timestamptz,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(organization_id,kind,hour)); CREATE INDEX IF NOT EXISTS alerts_recent ON reliability_alerts(organization_id,created_at DESC,id DESC)`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }
  async enqueue(org: string, kind: ReliabilityAlert['kind']): Promise<void> {
    z.string().uuid().parse(org);
    z.enum(['availability', 'latency', 'recovery']).parse(kind);
    await this.initialize();
    await this.pool.query(
      `INSERT INTO reliability_alerts(id,organization_id,kind,hour) VALUES($1,$2,$3,date_trunc('hour',clock_timestamp())) ON CONFLICT(organization_id,kind,hour) DO NOTHING`,
      [randomUUID(), org, kind]
    );
  }
  async list(org: string, before?: string, limit = 100): Promise<ReliabilityAlert[]> {
    z.string().uuid().optional().parse(before);
    z.number().int().min(1).max(100).parse(limit);
    z.string().uuid().parse(org);
    await this.initialize();
    const result = await this.pool.query<{
      id: string;
      organization_id: string;
      kind: ReliabilityAlert['kind'];
      status: string;
      attempts: number;
      created_at: Date;
    }>(
      'SELECT id,organization_id,kind,status,attempts,created_at FROM reliability_alerts WHERE organization_id=$1 AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM reliability_alerts WHERE organization_id=$1 AND id=$2)) ORDER BY created_at DESC,id DESC LIMIT $3',
      [org, before ?? null, limit]
    );
    return result.rows.map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      kind: row.kind,
      status: row.status,
      attempts: row.attempts,
      createdAt: row.created_at.toISOString(),
    }));
  }
  async redrive(org: string, id: string): Promise<boolean> {
    z.string().uuid().parse(org);
    z.string().uuid().parse(id);
    await this.initialize();
    const r = await this.pool.query(
      "UPDATE reliability_alerts SET status='retry',attempts=0,next_attempt=now(),lease=NULL,lease_until=NULL WHERE organization_id=$1 AND id=$2 AND status='failed'",
      [org, id]
    );
    return r.rowCount === 1;
  }
  async deliver(
    send: (alert: ReliabilityAlert) => Promise<'delivered' | 'inbox'>
  ): Promise<number> {
    await this.initialize();
    await this.pool.query(
      `UPDATE reliability_alerts SET status='failed',lease=NULL,lease_until=NULL WHERE status IN ('pending','retry') AND attempts>=5 AND (lease_until IS NULL OR lease_until<clock_timestamp())`
    );
    const token = randomUUID();
    const result = await this.pool.query<{
      id: string;
      organization_id: string;
      kind: ReliabilityAlert['kind'];
      attempts: number;
      created_at: Date;
    }>(
      `WITH candidates AS(SELECT id FROM reliability_alerts WHERE status IN ('pending','retry') AND attempts<5 AND next_attempt<=clock_timestamp() AND (lease_until IS NULL OR lease_until<clock_timestamp()) ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED) UPDATE reliability_alerts a SET lease=$1,lease_until=clock_timestamp()+interval '60 seconds',attempts=a.attempts+1 FROM candidates c WHERE a.id=c.id RETURNING a.id,a.organization_id,a.kind,a.attempts,a.created_at`,
      [token]
    );
    let delivered = 0;
    for (const row of result.rows) {
      let status: string;
      try {
        status = await send({
          id: row.id,
          organizationId: row.organization_id,
          kind: row.kind,
          status: 'pending',
          attempts: row.attempts,
          createdAt: row.created_at.toISOString(),
        });
      } catch {
        status = row.attempts >= 5 ? 'failed' : 'retry';
      }
      const updated = await this.pool.query(
        `UPDATE reliability_alerts SET status=$3,lease=NULL,lease_until=NULL,next_attempt=clock_timestamp()+LEAST(3600,power(2,attempts)*30)*interval '1 second' WHERE id=$1 AND lease=$2 AND lease_until>clock_timestamp()`,
        [row.id, token, status]
      );
      if (updated.rowCount === 1 && (status === 'delivered' || status === 'inbox')) delivered++;
    }
    return delivered;
  }
}
