import { createHash, randomUUID } from 'node:crypto';

import type { Pool } from 'pg';
import { z } from 'zod';

import { IncidentEvaluationCaseSchema, ReviewedFeedbackSchema } from '@nexus/evaluations';
import { redactSensitive, type AuthenticatedUser } from '@nexus/shared';
export const FeedbackInputSchema = z
  .object({ executionId: z.string().uuid(), correction: IncidentEvaluationCaseSchema })
  .strict();
export class PostgresFeedbackStore {
  private ready: Promise<void> | undefined;
  constructor(private readonly pool: Pool) {}
  private async initialize(): Promise<void> {
    this.ready ??= this.pool
      .query(
        `CREATE TABLE IF NOT EXISTS agent_feedback (id uuid PRIMARY KEY,organization_id text NOT NULL,execution_id text NOT NULL,submitted_by text NOT NULL,reviewed_by text,status text NOT NULL DEFAULT 'pending',correction jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),reviewed_at timestamptz)`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }
  async submit(actor: AuthenticatedUser, raw: unknown): Promise<{ id: string; status: 'pending' }> {
    const input = FeedbackInputSchema.parse(raw),
      correction = IncidentEvaluationCaseSchema.parse(redactSensitive(input.correction)),
      id = randomUUID();
    await this.initialize();
    const result = await this.pool.query(
      `INSERT INTO agent_feedback (id,organization_id,execution_id,submitted_by,correction) SELECT $1,$2,$3,$4,$5::jsonb WHERE EXISTS (SELECT 1 FROM executions WHERE id::text=$3 AND organization_id::text=$2 AND deleted_at IS NULL) RETURNING id`,
      [id, actor.organizationId, input.executionId, actor.userId, JSON.stringify(correction)]
    );
    if (result.rowCount !== 1) throw new Error('Feedback execution unavailable');
    return { id, status: 'pending' };
  }
  async review(
    actor: AuthenticatedUser,
    id: string,
    decision: 'approved' | 'rejected'
  ): Promise<void> {
    await this.initialize();
    const result = await this.pool.query(
      `UPDATE agent_feedback SET status=$4,reviewed_by=$3,reviewed_at=now() WHERE id::text=$1 AND organization_id=$2 AND submitted_by<>$3 AND status='pending' RETURNING id`,
      [id, actor.organizationId, actor.userId, decision]
    );
    if (result.rowCount !== 1) throw new Error('Feedback review conflict');
  }
  async list(organizationId: string): Promise<readonly Record<string, unknown>[]> {
    await this.initialize();
    return (
      await this.pool.query(
        'SELECT id,execution_id,submitted_by,reviewed_by,status,correction,created_at,reviewed_at FROM agent_feedback WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 200',
        [organizationId]
      )
    ).rows as Record<string, unknown>[];
  }
  async export(organizationId: string): Promise<z.infer<typeof ReviewedFeedbackSchema>> {
    await this.initialize();
    const result = await this.pool.query<{
      id: string;
      execution_id: string;
      submitted_by: string;
      reviewed_by: string;
      correction: unknown;
    }>(
      "SELECT id,execution_id,submitted_by,reviewed_by,correction FROM agent_feedback WHERE organization_id=$1 AND status='approved' ORDER BY id LIMIT 1001",
      [organizationId]
    );
    if (result.rows.length > 1000) throw new Error('Feedback export exceeds limit');
    return ReviewedFeedbackSchema.parse({
      schemaVersion: 1,
      records: result.rows.map((row) => ({
        id: row.id,
        executionId: row.execution_id,
        submittedBy: row.submitted_by,
        reviewedBy: row.reviewed_by,
        status: 'approved',
        correction: IncidentEvaluationCaseSchema.parse(row.correction),
        sha256: createHash('sha256')
          .update(JSON.stringify(IncidentEvaluationCaseSchema.parse(row.correction)))
          .digest('hex'),
      })),
    });
  }
}
