/**
 * @nexus/worker - Checkpoint Resume & Worker Failover Coordinator
 * Phase 34: Resumes mid-flight workflows from the last completed activity after worker crash or restart,
 * tracks max 10 resumes per execution, regenerates expired idempotency keys, and records audit events.
 */

import {
  DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  type IdempotencyStore,
  buildIdempotencyPartitionKey,
  generateIdempotencyKey,
  hashIdempotentPayload,
} from '@nexus/shared';

import type { ExecutionHistoryStore } from './execution-history';

export const MAX_CHECKPOINT_RESUMES = 10;

export interface CheckpointResumeAuditEntry {
  readonly executionId: string;
  readonly organizationId: string;
  readonly action: 'EXECUTION_RESUMED' | 'EXECUTION_RESUME_LIMIT_EXCEEDED';
  readonly resumedFrom: string | null;
  readonly resumedAt: string;
  readonly reason: string;
  readonly resumeCount: number;
  readonly workerId: string;
}

export interface CheckpointResumeAuditRecorder {
  record(entry: CheckpointResumeAuditEntry): Promise<void>;
}

export class InMemoryCheckpointResumeAuditRecorder implements CheckpointResumeAuditRecorder {
  readonly entries: CheckpointResumeAuditEntry[] = [];

  async record(entry: CheckpointResumeAuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}

export interface RegeneratedResumeKey {
  readonly stepName: string;
  readonly idempotencyKey: string;
  readonly regenerated: boolean;
}

export interface WorkerCheckpointResumeResult {
  readonly executionId: string;
  readonly organizationId: string;
  readonly resumedFrom: string | null;
  readonly resumedAt: string;
  readonly reason: string;
  readonly resumeCount: number;
  readonly completedSteps: readonly string[];
  readonly pendingSteps: readonly string[];
  readonly stepIdempotencyKeys: readonly RegeneratedResumeKey[];
}

export async function prepareWorkerCheckpointResume(params: {
  readonly executionId: string;
  readonly organizationId: string;
  readonly orderedSteps: readonly string[];
  readonly historyStore: ExecutionHistoryStore;
  readonly idempotencyStore?: IdempotencyStore | undefined;
  readonly existingResumeCount: number;
  readonly reason: string;
  readonly workerId: string;
  readonly auditRecorder?: CheckpointResumeAuditRecorder | undefined;
}): Promise<WorkerCheckpointResumeResult> {
  const resumedAt = new Date().toISOString();
  const nextResumeCount = params.existingResumeCount + 1;

  if (nextResumeCount > MAX_CHECKPOINT_RESUMES) {
    if (params.auditRecorder !== undefined) {
      await params.auditRecorder.record({
        executionId: params.executionId,
        organizationId: params.organizationId,
        action: 'EXECUTION_RESUME_LIMIT_EXCEEDED',
        resumedFrom: null,
        resumedAt,
        reason: params.reason,
        resumeCount: params.existingResumeCount,
        workerId: params.workerId,
      });
    }
    throw new Error(
      `Checkpoint resume limit exceeded for execution "${params.executionId}" (max ${MAX_CHECKPOINT_RESUMES} resumes allowed)`
    );
  }

  const completedSteps: string[] = [];
  const pendingSteps: string[] = [];

  for (const stepName of params.orderedSteps) {
    const existingStep = await params.historyStore.findCompletedStep(
      params.executionId,
      `${params.executionId}:${stepName}`
    );
    if (existingStep !== undefined) {
      completedSteps.push(stepName);
    } else {
      pendingSteps.push(stepName);
    }
  }

  const resumedFrom =
    completedSteps.length > 0 ? (completedSteps[completedSteps.length - 1] ?? null) : null;

  const stepIdempotencyKeys: RegeneratedResumeKey[] = [];
  const nowMs = Date.now();

  for (const stepName of pendingSteps) {
    const actionType = `WORKER_ACTIVITY:${stepName}`;
    const originalKey = generateIdempotencyKey({
      organizationId: params.organizationId,
      actionType,
      resourceId: `${params.executionId}:0`,
      timestampMs: 0,
    });
    const partitionKey = buildIdempotencyPartitionKey(
      params.organizationId,
      actionType,
      originalKey
    );

    const existingCached =
      params.idempotencyStore !== undefined
        ? await params.idempotencyStore.get(partitionKey)
        : undefined;

    if (existingCached !== undefined) {
      stepIdempotencyKeys.push({
        stepName,
        idempotencyKey: existingCached.idempotencyKey,
        regenerated: false,
      });
      continue;
    }

    // Regenerate fresh valid idempotency key when missing/expired
    const freshKey = generateIdempotencyKey({
      organizationId: params.organizationId,
      actionType,
      resourceId: `${params.executionId}:resume-${nextResumeCount}`,
      timestampMs: nowMs,
    });

    if (params.idempotencyStore !== undefined) {
      const freshPartitionKey = buildIdempotencyPartitionKey(
        params.organizationId,
        actionType,
        freshKey
      );
      await params.idempotencyStore.set(
        {
          partitionKey: freshPartitionKey,
          idempotencyKey: freshKey,
          organizationId: params.organizationId,
          actionType,
          requestHash: hashIdempotentPayload({ executionId: params.executionId, stepName }),
          statusCode: 202,
          result: { status: 'pending_resume', resumeCount: nextResumeCount },
          createdAt: resumedAt,
          expiresAt: new Date(nowMs + DEFAULT_IDEMPOTENCY_TTL_SECONDS * 1000).toISOString(),
        },
        DEFAULT_IDEMPOTENCY_TTL_SECONDS
      );
    }

    stepIdempotencyKeys.push({
      stepName,
      idempotencyKey: freshKey,
      regenerated: true,
    });
  }

  if (params.auditRecorder !== undefined) {
    await params.auditRecorder.record({
      executionId: params.executionId,
      organizationId: params.organizationId,
      action: 'EXECUTION_RESUMED',
      resumedFrom,
      resumedAt,
      reason: params.reason,
      resumeCount: nextResumeCount,
      workerId: params.workerId,
    });
  }

  return {
    executionId: params.executionId,
    organizationId: params.organizationId,
    resumedFrom,
    resumedAt,
    reason: params.reason,
    resumeCount: nextResumeCount,
    completedSteps,
    pendingSteps,
    stepIdempotencyKeys,
  };
}
