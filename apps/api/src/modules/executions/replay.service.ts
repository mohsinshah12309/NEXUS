/**
 * @nexus/api - Workflow Replay & Time-Travel Debugging Service
 * Phase 33: Deterministic Event Reconstruction, Step Inspection & Checkpoint Restart
 */

import crypto from 'node:crypto';

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import type {
  CheckpointIdempotencyKeyDTO,
  CheckpointReplayRequestDTO,
  CheckpointReplayResponseDTO,
  ExecutionReplayTimelineResponseDTO,
  ReplayStepSnapshotDTO,
} from '@nexus/contracts';
import { type AuthenticatedUser, generateIdempotencyKey } from '@nexus/shared';

import { AuditService } from '../audit/audit.service';

import {
  type ExecutionHistoryRecord,
  type ExecutionStepHistoryRecord,
  ExecutionsStore,
} from './executions.store';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function advanceStateFromStep(
  previousState: Readonly<Record<string, unknown>>,
  step: ExecutionStepHistoryRecord,
  stepIndex: number
): Record<string, unknown> {
  const nextState: Record<string, unknown> = {
    ...previousState,
    lastStepIndex: stepIndex,
    lastStepName: step.stepName,
    lastStepStatus: step.status,
  };

  if (step.status === 'failed') {
    if (step.error !== null) {
      nextState['lastError'] = step.error;
    }
    return nextState;
  }

  const prevStepOutputs = isPlainRecord(previousState['stepOutputs'])
    ? { ...previousState['stepOutputs'] }
    : {};
  prevStepOutputs[step.stepName] = step.output;
  nextState['stepOutputs'] = prevStepOutputs;
  nextState['lastOutput'] = step.output;
  if (isPlainRecord(step.output)) {
    for (const [key, val] of Object.entries(step.output)) {
      nextState[key] = val;
    }
  }
  return nextState;
}

@Injectable()
export class ReplayService {
  constructor(
    private readonly executionsStore: ExecutionsStore,
    private readonly auditService: AuditService
  ) {}

  private async loadSourceExecutionAndSteps(
    organizationId: string,
    executionId: string
  ): Promise<{
    readonly execution: ExecutionHistoryRecord;
    readonly steps: readonly ExecutionStepHistoryRecord[];
  }> {
    const execution = await this.executionsStore.findExecutionByIdScoped(
      organizationId,
      executionId,
      true
    );
    if (execution === undefined) {
      throw new NotFoundException(
        `Execution "${executionId}" not found for organization "${organizationId}"`
      );
    }

    const steps = await this.executionsStore.listStepsByExecutionScoped(
      organizationId,
      executionId
    );
    return { execution, steps };
  }

  private buildTimelineSnapshots(
    execution: ExecutionHistoryRecord,
    steps: readonly ExecutionStepHistoryRecord[]
  ): {
    readonly initialState: Record<string, unknown>;
    readonly finalState: Record<string, unknown>;
    readonly failedStepIndex: number | null;
    readonly timeline: readonly ReplayStepSnapshotDTO[];
  } {
    const initialState: Record<string, unknown> = { ...execution.input };
    let currentState: Record<string, unknown> = { ...initialState };
    let failedStepIndex: number | null = null;
    const timeline: ReplayStepSnapshotDTO[] = [];

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      if (step === undefined) {
        continue;
      }
      const stepIndex = i + 1;
      const stateBefore = { ...currentState };
      const stateAfter = advanceStateFromStep(stateBefore, step, stepIndex);
      if (step.status === 'failed' && failedStepIndex === null) {
        failedStepIndex = stepIndex;
      }

      timeline.push({
        stepIndex,
        stepId: step.id,
        stepName: step.stepName,
        agentId: step.agentId,
        toolId: step.toolId,
        status: step.status,
        durationMs: step.durationMs,
        retryCount: step.retryCount,
        input: step.input,
        output: step.output,
        error: step.error,
        stateBefore,
        stateAfter,
        createdAt: step.createdAt.toISOString(),
      });

      currentState = stateAfter;
    }

    return {
      initialState,
      finalState: currentState,
      failedStepIndex,
      timeline,
    };
  }

  /**
   * Deterministically reconstruct execution state without invoking external tools or mutating production rows.
   */
  async reconstructTimeline(
    organizationId: string,
    executionId: string
  ): Promise<ExecutionReplayTimelineResponseDTO> {
    const { execution, steps } = await this.loadSourceExecutionAndSteps(
      organizationId,
      executionId
    );
    const { initialState, finalState, failedStepIndex, timeline } = this.buildTimelineSnapshots(
      execution,
      steps
    );

    return {
      executionId: execution.id,
      organizationId: execution.organizationId,
      workflowVersionId: execution.workflowVersionId,
      status: execution.status,
      deterministic: true,
      modifiesProductionData: false,
      initialState,
      finalState,
      failedStepIndex,
      totalSteps: timeline.length,
      timeline: [...timeline],
    };
  }

  /**
   * Time-travel inspect a single step by stepId or 1-based stepIndex.
   */
  async inspectStep(
    organizationId: string,
    executionId: string,
    selector: { readonly stepId?: string | undefined; readonly stepIndex?: number | undefined }
  ): Promise<ReplayStepSnapshotDTO> {
    const timelineResponse = await this.reconstructTimeline(organizationId, executionId);
    const matched = timelineResponse.timeline.find((entry) => {
      if (selector.stepId !== undefined) {
        return entry.stepId === selector.stepId;
      }
      if (selector.stepIndex !== undefined) {
        return entry.stepIndex === selector.stepIndex;
      }
      return false;
    });

    if (matched === undefined) {
      throw new NotFoundException(`Replay step not found in execution "${executionId}"`);
    }

    return matched;
  }

  /**
   * Fork a new execution from step N's output with freshly generated idempotency keys.
   * Never mutates the source execution or re-triggers already-completed tool calls.
   */
  async createExecutionFromCheckpoint(params: {
    readonly user: AuthenticatedUser;
    readonly sourceExecutionId: string;
    readonly dto: CheckpointReplayRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<CheckpointReplayResponseDTO> {
    const { execution, steps } = await this.loadSourceExecutionAndSteps(
      params.user.organizationId,
      params.sourceExecutionId
    );

    if (steps.length === 0) {
      throw new BadRequestException(
        `Cannot create checkpoint replay for execution "${params.sourceExecutionId}" with no recorded steps`
      );
    }

    const { timeline, failedStepIndex } = this.buildTimelineSnapshots(execution, steps);

    let targetSnapshot: ReplayStepSnapshotDTO | undefined;
    if (params.dto.fromStepId !== undefined) {
      targetSnapshot = timeline.find((item) => item.stepId === params.dto.fromStepId);
    } else if (params.dto.fromStepIndex !== undefined) {
      targetSnapshot = timeline.find((item) => item.stepIndex === params.dto.fromStepIndex);
    } else if (failedStepIndex !== null) {
      const defaultIndex = Math.max(1, failedStepIndex - 1);
      targetSnapshot = timeline.find((item) => item.stepIndex === defaultIndex);
    } else {
      targetSnapshot = timeline[timeline.length - 1];
    }

    if (targetSnapshot === undefined) {
      throw new BadRequestException(
        `Invalid checkpoint target for execution "${params.sourceExecutionId}"`
      );
    }

    const newExecutionId = crypto.randomUUID();
    const checkpointState: Record<string, unknown> = {
      ...targetSnapshot.stateAfter,
      _checkpoint: {
        sourceExecutionId: execution.id,
        checkpointStepIndex: targetSnapshot.stepIndex,
        checkpointStepId: targetSnapshot.stepId,
        checkpointStepName: targetSnapshot.stepName,
        reason: params.dto.reason ?? 'Time-travel checkpoint replay',
      },
    };

    const remainingSteps = timeline.filter((item) => item.stepIndex > targetSnapshot.stepIndex);
    const stepsForKeyGen = remainingSteps.length > 0 ? remainingSteps : [targetSnapshot];

    const nowMs = Date.now();
    const generatedIdempotencyKeys: CheckpointIdempotencyKeyDTO[] = stepsForKeyGen.map((item) => ({
      stepIndex: item.stepIndex,
      stepName: item.stepName,
      idempotencyKey: generateIdempotencyKey({
        organizationId: execution.organizationId,
        actionType: `CHECKPOINT_REPLAY:${item.stepName}`,
        resourceId: `${newExecutionId}:${item.stepIndex}`,
        timestampMs: nowMs,
      }),
    }));

    const created = await this.executionsStore.createExecutionScoped({
      id: newExecutionId,
      organizationId: execution.organizationId,
      workflowVersionId: execution.workflowVersionId,
      agentId: execution.agentId,
      status: 'pending',
      input: {
        ...checkpointState,
        checkpointIdempotencyKeys: generatedIdempotencyKeys,
      },
    });

    await this.auditService.recordSecurityEvent({
      organizationId: params.user.organizationId,
      actorUserId: params.user.userId,
      actorEmail: params.user.email,
      action: 'EXECUTION_CHECKPOINT_REPLAYED',
      resource: `/api/v1/executions/${execution.id}/replay/checkpoint`,
      requiredPermission: 'executions:write',
      outcome: 'allowed',
      reason: `Forked checkpoint execution "${newExecutionId}" from source "${execution.id}" at step #${targetSnapshot.stepIndex} (${targetSnapshot.stepName})`,
      ipAddress: params.ipAddress ?? null,
    });

    return {
      sourceExecutionId: execution.id,
      newExecutionId: created.id,
      organizationId: created.organizationId,
      workflowVersionId: created.workflowVersionId,
      checkpointStepIndex: targetSnapshot.stepIndex,
      checkpointStepId: targetSnapshot.stepId,
      checkpointState,
      generatedIdempotencyKeys,
      status: created.status,
      modifiesSourceData: false,
      createdAt: created.startedAt.toISOString(),
    };
  }
}
