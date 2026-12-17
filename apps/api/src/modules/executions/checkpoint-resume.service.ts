/**
 * @nexus/api - Checkpoint Resume Service
 * Phase 34: Resume Mid-Flight Executions From Last Completed Step With Max 10 Resumes & Idempotency Regeneration
 */

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

import type {
  ResumeExecutionRequestDTO,
  ResumeExecutionResponseDTO,
  ResumeMetadataDTO,
  ResumedIdempotencyKeyInfoDTO,
} from '@nexus/contracts';
import {
  type AuthenticatedUser,
  DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  type IdempotencyStore,
  buildIdempotencyPartitionKey,
  generateIdempotencyKey,
  hashIdempotentPayload,
} from '@nexus/shared';

import { AuditService } from '../audit/audit.service';
import { DlqService } from '../dlq/dlq.service';
import { IDEMPOTENCY_STORE_TOKEN } from '../idempotency/idempotency.service';
import { TemporalService } from '../temporal/temporal.service';

import { ExecutionsStore } from './executions.store';

export const MAX_EXECUTION_RESUMES = 10;

export interface TemporalContinuationMetadata {
  readonly status: 'signaled' | 'restarted' | 'db_only_fallback';
  readonly temporalReachable: boolean;
  readonly workflowId?: string | undefined;
  readonly runId?: string | undefined;
  readonly namespace?: string | undefined;
  readonly taskQueue?: string | undefined;
  readonly fallbackReason?: string | undefined;
}

export interface ResumeMetadataWithTemporalDTO extends ResumeMetadataDTO {
  readonly temporalContinuation: TemporalContinuationMetadata;
}

export interface ResumeExecutionWithTemporalResponseDTO extends ResumeExecutionResponseDTO {
  readonly resumeMetadata: ResumeMetadataWithTemporalDTO;
}

interface StoredResumeHistoryEnvelope {
  readonly resumeCount: number;
  readonly history: readonly ResumeMetadataDTO[];
}

function readOptionalString(
  input: Readonly<Record<string, unknown>>,
  key: string
): string | undefined {
  const value = input[key];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function readOptionalSeverity(
  input: Readonly<Record<string, unknown>>,
  key: string
): 'critical' | 'high' | 'medium' | 'low' | undefined {
  const value = readOptionalString(input, key)?.toLowerCase();
  if (value === 'critical' || value === 'high' || value === 'medium' || value === 'low') {
    return value;
  }
  return undefined;
}

function readOptionalStringArray(
  input: Readonly<Record<string, unknown>>,
  key: string
): readonly string[] | undefined {
  const value = input[key];
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
  return items.length > 0 ? items : undefined;
}

function isTemporalRequiredOnResume(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  return env['REQUIRE_TEMPORAL_ON_RESUME']?.trim().toLowerCase() === 'true';
}

function readStoredResumeHistory(
  input: Readonly<Record<string, unknown>>
): StoredResumeHistoryEnvelope {
  const raw = input['_resumeHistory'];
  if (typeof raw !== 'object' || raw === null) {
    return { resumeCount: 0, history: [] };
  }
  const obj = raw as { resumeCount?: unknown; history?: unknown };
  const resumeCount =
    typeof obj.resumeCount === 'number' && Number.isFinite(obj.resumeCount) && obj.resumeCount >= 0
      ? Math.floor(obj.resumeCount)
      : 0;
  const history = Array.isArray(obj.history) ? (obj.history as ResumeMetadataDTO[]) : [];
  return { resumeCount, history };
}

@Injectable()
export class CheckpointResumeService {
  private readonly logger = new Logger(CheckpointResumeService.name);

  constructor(
    private readonly executionsStore: ExecutionsStore,
    private readonly auditService: AuditService,
    @Inject(IDEMPOTENCY_STORE_TOKEN) private readonly idempotencyStore: IdempotencyStore,
    @Optional() private readonly dlqService?: DlqService,
    @Optional() private readonly temporalService?: TemporalService
  ) {}

  async resumeFromCheckpoint(params: {
    readonly user: AuthenticatedUser;
    readonly executionId: string;
    readonly dto: ResumeExecutionRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<ResumeExecutionWithTemporalResponseDTO> {
    const execution = await this.executionsStore.findExecutionByIdScoped(
      params.user.organizationId,
      params.executionId,
      false
    );
    if (execution === undefined) {
      throw new NotFoundException(
        `Execution "${params.executionId}" not found for organization "${params.user.organizationId}"`
      );
    }

    if (execution.status === 'completed') {
      throw new BadRequestException(
        `Execution "${params.executionId}" is already completed and does not require resume`
      );
    }

    const storedMeta = readStoredResumeHistory(execution.input);
    if (storedMeta.resumeCount >= MAX_EXECUTION_RESUMES) {
      if (this.dlqService !== undefined) {
        await this.dlqService.enqueueFailedExecution({
          organizationId: params.user.organizationId,
          actorUserId: params.user.userId,
          actorEmail: params.user.email,
          dto: {
            executionId: execution.id,
            ...(execution.agentId !== null ? { agentId: execution.agentId } : {}),
            errorType: 'max_resumes_exhausted',
            failureReason: `Execution "${execution.id}" exceeded max checkpoint resumes (${MAX_EXECUTION_RESUMES})`,
            retryCount: storedMeta.resumeCount,
            maxRetries: MAX_EXECUTION_RESUMES,
            metadata: { source: 'checkpoint_resume' },
          },
          ipAddress: params.ipAddress,
        });
      }
      await this.auditService.recordSecurityEvent({
        organizationId: params.user.organizationId,
        actorUserId: params.user.userId,
        actorEmail: params.user.email,
        action: 'EXECUTION_RESUME_LIMIT_EXCEEDED',
        resource: `/api/v1/executions/${execution.id}/resume`,
        requiredPermission: 'executions:write',
        outcome: 'denied',
        reason: `Resume rejected: execution "${execution.id}" reached max limit of ${MAX_EXECUTION_RESUMES} resumes`,
        ipAddress: params.ipAddress ?? null,
      });
      throw new ConflictException(
        `Execution "${execution.id}" exceeded maximum resume attempts (${MAX_EXECUTION_RESUMES})`
      );
    }

    const recordedSteps = await this.executionsStore.listStepsByExecutionScoped(
      params.user.organizationId,
      execution.id
    );
    const completedSteps = recordedSteps.filter((step) => step.status === 'completed');
    const lastCompleted =
      completedSteps.length > 0 ? completedSteps[completedSteps.length - 1] : undefined;
    const resumedFrom = lastCompleted?.stepName ?? null;
    const completedNames = new Set(completedSteps.map((step) => step.stepName));

    const pendingStepsRemaining = (
      params.dto.expectedSteps ??
      recordedSteps.filter((step) => step.status !== 'completed').map((step) => step.stepName)
    ).filter((name) => !completedNames.has(name));

    const stepsToEnsureKeys =
      pendingStepsRemaining.length > 0
        ? pendingStepsRemaining
        : [resumedFrom ?? 'resume-continuation'];

    const now = new Date();
    const resumedAt = now.toISOString();
    const nextResumeCount = storedMeta.resumeCount + 1;
    const regeneratedIdempotencyKeys: ResumedIdempotencyKeyInfoDTO[] = [];

    for (const stepName of stepsToEnsureKeys) {
      const actionType = `CHECKPOINT_RESUME:${stepName}`;
      const priorKey = generateIdempotencyKey({
        organizationId: params.user.organizationId,
        actionType,
        resourceId: `${execution.id}:attempt:${storedMeta.resumeCount}`,
        timestampMs: execution.startedAt.getTime(),
      });
      const priorPartition = buildIdempotencyPartitionKey(
        params.user.organizationId,
        actionType,
        priorKey
      );
      const existingCached = await this.idempotencyStore.get(priorPartition);
      if (existingCached !== undefined) {
        regeneratedIdempotencyKeys.push({
          stepName,
          idempotencyKey: existingCached.idempotencyKey,
          regenerated: false,
        });
        continue;
      }

      const freshKey = generateIdempotencyKey({
        organizationId: params.user.organizationId,
        actionType,
        resourceId: `${execution.id}:resume:${nextResumeCount}:${stepName}`,
        timestampMs: now.getTime(),
      });
      const freshPartition = buildIdempotencyPartitionKey(
        params.user.organizationId,
        actionType,
        freshKey
      );
      await this.idempotencyStore.set(
        {
          partitionKey: freshPartition,
          idempotencyKey: freshKey,
          organizationId: params.user.organizationId,
          actionType,
          requestHash: hashIdempotentPayload({
            executionId: execution.id,
            stepName,
            resumeCount: nextResumeCount,
          }),
          statusCode: 202,
          result: { executionId: execution.id, stepName, resumeCount: nextResumeCount },
          createdAt: resumedAt,
          expiresAt: new Date(now.getTime() + DEFAULT_IDEMPOTENCY_TTL_SECONDS * 1000).toISOString(),
        },
        DEFAULT_IDEMPOTENCY_TTL_SECONDS
      );

      regeneratedIdempotencyKeys.push({
        stepName,
        idempotencyKey: freshKey,
        regenerated: true,
      });
    }

    const temporalContinuation = await this.dispatchTemporalResume({
      user: params.user,
      execution,
      resumedFrom,
      nextResumeCount,
      reason: params.dto.reason,
      workerId: params.dto.workerId ?? null,
      pendingStepsRemaining,
      ipAddress: params.ipAddress,
    });

    const resumeMetadata: ResumeMetadataWithTemporalDTO = {
      resumedFrom,
      resumedAt,
      reason: params.dto.reason,
      resumeCount: nextResumeCount,
      maxResumes: 10,
      workerId: params.dto.workerId ?? null,
      regeneratedIdempotencyKeys,
      temporalContinuation,
    };

    const updatedInput: Record<string, unknown> = {
      ...execution.input,
      ...(temporalContinuation.workflowId !== undefined
        ? { temporalWorkflowId: temporalContinuation.workflowId }
        : {}),
      _resumeHistory: {
        resumeCount: nextResumeCount,
        history: [...storedMeta.history, resumeMetadata],
      },
    };

    const updated = await this.executionsStore.updateExecutionStatusScoped({
      organizationId: params.user.organizationId,
      executionId: execution.id,
      status: 'running',
      input: updatedInput,
      completedAt: null,
    });

    if (updated === undefined) {
      throw new NotFoundException(`Execution "${execution.id}" could not be resumed`);
    }

    const temporalSummary =
      temporalContinuation.status === 'db_only_fallback'
        ? `temporal=db_only_fallback (${temporalContinuation.fallbackReason ?? 'unreachable'})`
        : `temporal=${temporalContinuation.status} (workflowId=${temporalContinuation.workflowId ?? 'unknown'}, runId=${temporalContinuation.runId ?? 'unknown'})`;

    await this.auditService.recordSecurityEvent({
      organizationId: params.user.organizationId,
      actorUserId: params.user.userId,
      actorEmail: params.user.email,
      action: 'EXECUTION_RESUMED',
      resource: `/api/v1/executions/${execution.id}/resume`,
      requiredPermission: 'executions:write',
      outcome: 'allowed',
      reason: `Resumed execution "${execution.id}" from "${resumedFrom ?? 'start'}" (#${nextResumeCount}/${MAX_EXECUTION_RESUMES}, reason=${params.dto.reason}, ${temporalSummary})`,
      ipAddress: params.ipAddress ?? null,
    });

    return {
      executionId: updated.id,
      organizationId: updated.organizationId,
      status: updated.status,
      completedStepCount: completedSteps.length,
      pendingStepsRemaining,
      resumeMetadata,
    };
  }

  private async dispatchTemporalResume(params: {
    readonly user: AuthenticatedUser;
    readonly execution: {
      readonly id: string;
      readonly organizationId: string;
      readonly workflowVersionId: string;
      readonly input: Readonly<Record<string, unknown>>;
    };
    readonly resumedFrom: string | null;
    readonly nextResumeCount: number;
    readonly reason: string;
    readonly workerId: string | null;
    readonly pendingStepsRemaining: readonly string[];
    readonly ipAddress?: string | undefined;
  }): Promise<TemporalContinuationMetadata> {
    const requireTemporal = isTemporalRequiredOnResume();
    const { execution } = params;

    if (this.temporalService === undefined) {
      const reason = 'TemporalService is not configured';
      if (requireTemporal) {
        await this.auditService.recordSecurityEvent({
          organizationId: params.user.organizationId,
          actorUserId: params.user.userId,
          actorEmail: params.user.email,
          action: 'EXECUTION_RESUME_TEMPORAL_FAILED',
          resource: `/api/v1/executions/${execution.id}/resume`,
          requiredPermission: 'executions:write',
          outcome: 'denied',
          reason: `Checkpoint resume blocked (REQUIRE_TEMPORAL_ON_RESUME=true): ${reason}`,
          ipAddress: params.ipAddress ?? null,
        });
        throw new ServiceUnavailableException(
          `Cannot resume execution "${execution.id}": ${reason} (REQUIRE_TEMPORAL_ON_RESUME=true)`
        );
      }
      return {
        status: 'db_only_fallback',
        temporalReachable: false,
        fallbackReason: reason,
      };
    }

    const workflowId =
      readOptionalString(execution.input, 'temporalWorkflowId') ??
      readOptionalString(execution.input, 'workflowId');
    const incidentId =
      readOptionalString(execution.input, 'incidentId') ??
      readOptionalString(execution.input, 'inc') ??
      execution.id;
    const title =
      readOptionalString(execution.input, 'title') ??
      readOptionalString(execution.input, 'incidentTitle') ??
      `Resumed execution ${execution.id}`;
    const description =
      readOptionalString(execution.input, 'description') ??
      `Checkpoint resume #${params.nextResumeCount} (${params.reason})`;
    const severity = readOptionalSeverity(execution.input, 'severity') ?? 'medium';
    const affectedServices = readOptionalStringArray(execution.input, 'affectedServices') ?? [
      'platform',
    ];

    try {
      if (typeof this.temporalService.resumeOrRestartWorkflow === 'function') {
        const outcome = await this.temporalService.resumeOrRestartWorkflow({
          workflowId,
          executionId: execution.id,
          incidentId,
          organizationId: params.user.organizationId,
          title,
          description,
          severity,
          affectedServices,
          workflowVersionId: execution.workflowVersionId,
          resumedFrom: params.resumedFrom,
          resumeCount: params.nextResumeCount,
          reason: params.reason,
          workerId: params.workerId,
          pendingStepsRemaining: params.pendingStepsRemaining,
        });
        return {
          status: outcome.mode,
          temporalReachable: true,
          workflowId: outcome.workflowId,
          runId: outcome.runId,
          namespace: outcome.namespace,
          taskQueue: outcome.taskQueue,
        };
      }

      const started = await this.temporalService.startIncidentInvestigationWorkflow({
        workflowId,
        executionId: execution.id,
        incidentId,
        organizationId: params.user.organizationId,
        title,
        description,
        severity,
        affectedServices,
        workflowVersionId: execution.workflowVersionId,
      });
      return {
        status: 'restarted',
        temporalReachable: true,
        workflowId: started.workflowId,
        runId: started.runId,
        namespace: started.namespace,
        taskQueue: started.taskQueue,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (requireTemporal) {
        await this.auditService.recordSecurityEvent({
          organizationId: params.user.organizationId,
          actorUserId: params.user.userId,
          actorEmail: params.user.email,
          action: 'EXECUTION_RESUME_TEMPORAL_FAILED',
          resource: `/api/v1/executions/${execution.id}/resume`,
          requiredPermission: 'executions:write',
          outcome: 'denied',
          reason: `Checkpoint resume Temporal dispatch failed (REQUIRE_TEMPORAL_ON_RESUME=true): ${message}`,
          ipAddress: params.ipAddress ?? null,
        });
        if (error instanceof ServiceUnavailableException) {
          throw error;
        }
        throw new ServiceUnavailableException(
          `Failed to resume execution "${execution.id}" on Temporal: ${message}`
        );
      }

      this.logger.warn(
        `Execution "${execution.id}" resumed in DB-only fallback mode because Temporal dispatch failed: ${message}`
      );
      return {
        status: 'db_only_fallback',
        temporalReachable: false,
        fallbackReason: message,
      };
    }
  }
}
