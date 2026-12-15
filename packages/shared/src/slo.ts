import type { Pool } from 'pg';
import { z } from 'zod';
export interface Sli {
  readonly samples: number;
  readonly good: number;
  readonly ratio: number | null;
  readonly target: number;
  readonly status: 'insufficient_data' | 'meeting' | 'breaching';
}
export function evaluateSli(samples: number, good: number, target: number): Sli {
  z.number().int().nonnegative().safe().parse(samples);
  z.number().int().min(0).max(samples).parse(good);
  z.number().gt(0).lt(1).parse(target);
  const ratio = samples === 0 ? null : good / samples;
  return {
    samples,
    good,
    ratio,
    target,
    status: samples < 100 ? 'insufficient_data' : (ratio ?? 0) >= target ? 'meeting' : 'breaching',
  };
}
export interface SloReport {
  readonly contractualSla: false;
  readonly windowMinutes: number;
  readonly apiAvailability: Sli;
  readonly apiLatency: Sli;
  readonly recoveryWithinFiveMinutes: Sli;
}
export class PostgresSloStore {
  private ready: Promise<void> | undefined;
  constructor(private readonly pool: Pool) {}
  async initialize(): Promise<void> {
    this.ready ??= this.pool
      .query(
        `DO $$ BEGIN PERFORM pg_advisory_xact_lock(hashtext('nexus-slo-schema')); END $$; CREATE TABLE IF NOT EXISTS slo_minutes(organization_id uuid NOT NULL,minute timestamptz NOT NULL,requests bigint NOT NULL,available bigint NOT NULL,fast bigint NOT NULL,PRIMARY KEY(organization_id,minute))`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }
  async recordHttp(org: string, status: number, durationMs: number): Promise<void> {
    z.string().uuid().parse(org);
    z.number().int().min(100).max(599).parse(status);
    z.number().finite().nonnegative().parse(durationMs);
    if (status >= 400 && status < 500) return;
    await this.initialize();
    await this.pool.query(
      `INSERT INTO slo_minutes VALUES($1,date_trunc('minute',clock_timestamp()),1,$2,$3) ON CONFLICT(organization_id,minute) DO UPDATE SET requests=slo_minutes.requests+1,available=slo_minutes.available+EXCLUDED.available,fast=slo_minutes.fast+EXCLUDED.fast`,
      [org, status < 500 ? 1 : 0, status < 500 && durationMs <= 1000 ? 1 : 0]
    );
  }
  async read(org: string, windowMinutes = 43200): Promise<SloReport> {
    z.string().uuid().parse(org);
    z.number().int().min(1).max(43200).parse(windowMinutes);
    await this.initialize();
    const result = await this.pool.query<{ requests: string; available: string; fast: string }>(
      `SELECT COALESCE(SUM(requests),0)::text requests,COALESCE(SUM(available),0)::text available,COALESCE(SUM(fast),0)::text fast FROM slo_minutes WHERE organization_id=$1 AND minute>=date_trunc('minute',clock_timestamp()-$2*interval '1 minute')`,
      [org, windowMinutes]
    );
    const row = result.rows[0];
    const recovery = await this.pool.query<{ samples: string; good: string }>(
      `SELECT count(*)::text samples,count(*) FILTER(WHERE s.output->'recoveryEvidence'->>'status'='healthy' AND s.created_at>=e.started_at AND s.created_at-e.started_at<=interval '5 minutes')::text good FROM execution_steps s JOIN executions e ON e.id=s.execution_id AND e.organization_id=s.organization_id WHERE s.organization_id=$1 AND s.step_name='verifyRecovery' AND s.status='completed' AND s.created_at>=clock_timestamp()-$2*interval '1 minute'`,
      [org, windowMinutes]
    );
    const recovered = recovery.rows[0];
    return {
      contractualSla: false,
      windowMinutes,
      apiAvailability: evaluateSli(Number(row?.requests ?? 0), Number(row?.available ?? 0), 0.995),
      apiLatency: evaluateSli(Number(row?.requests ?? 0), Number(row?.fast ?? 0), 0.95),
      recoveryWithinFiveMinutes: evaluateSli(
        Number(recovered?.samples ?? 0),
        Number(recovered?.good ?? 0),
        0.9
      ),
    };
  }
}
