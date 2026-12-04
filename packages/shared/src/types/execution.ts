/**
 * @nexus/shared - Execution & Step Domain Types
 * Phase 6: Shared TypeScript Types Package
 */

import type {
  AgentId,
  ExecutionId,
  ExecutionStepId,
  OrganizationId,
  ToolId,
  TransitionResult,
  WorkflowVersionId,
} from './common';

export const EXECUTION_STATUS_VALUES = [
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
] as const;

export type ExecutionStatus = (typeof EXECUTION_STATUS_VALUES)[number];

export const DLQ_RESOLUTION_STATUSES = [
  'pending',
  'retried',
  'aborted',
  'escalated',
  'resolved',
] as const;

export type DlqResolutionStatus = (typeof DLQ_RESOLUTION_STATUSES)[number];

export const DEFAULT_MAX_EXECUTION_RETRIES = 5;
export const DEFAULT_DLQ_ALERT_THRESHOLD = 5;

export interface Execution {
  readonly id: ExecutionId;
  readonly workflowVersionId: WorkflowVersionId | string;
  readonly organizationId: OrganizationId;
  readonly status: ExecutionStatus;
  readonly startedAt: Date;
  readonly completedAt?: Date;
  readonly totalCost: number;
  readonly totalTokens: number;
}

export interface ExecutionStep {
  readonly id: ExecutionStepId | string;
  readonly organizationId?: OrganizationId | undefined;
  readonly executionId: ExecutionId;
  readonly stepName: string;
  readonly agentId: AgentId;
  readonly toolId?: ToolId | string;
  readonly input: unknown;
  readonly output: unknown;
  readonly status: ExecutionStatus;
  readonly durationMs: number;
  readonly retryCount: number;
  readonly error?: string;
}

export type ExecutionState =
  | { readonly status: 'pending'; readonly queuedAt: Date }
  | { readonly status: 'running'; readonly startedAt: Date }
  | { readonly status: 'completed'; readonly startedAt: Date; readonly completedAt: Date }
  | {
      readonly status: 'failed';
      readonly startedAt: Date;
      readonly failedAt: Date;
      readonly error: string;
    }
  | {
      readonly status: 'cancelled';
      readonly cancelledAt: Date;
      readonly reason?: string | undefined;
    };

const VALID_EXECUTION_TRANSITIONS: Readonly<Record<ExecutionStatus, readonly ExecutionStatus[]>> = {
  pending: ['running', 'cancelled', 'failed'],
  running: ['completed', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
};

export function canTransitionExecutionStatus(from: ExecutionStatus, to: ExecutionStatus): boolean {
  return VALID_EXECUTION_TRANSITIONS[from].includes(to);
}

export function transitionExecutionStatus(
  current: ExecutionState,
  target: ExecutionStatus,
  context: {
    readonly timestamp: Date;
    readonly error?: string | undefined;
    readonly reason?: string | undefined;
  }
): TransitionResult<ExecutionState> {
  if (!canTransitionExecutionStatus(current.status, target)) {
    return {
      ok: false,
      reason: `Invalid execution status transition from "${current.status}" to "${target}".`,
    };
  }

  if (target === 'running') {
    return { ok: true, state: { status: 'running', startedAt: context.timestamp } };
  }

  if (target === 'completed') {
    if (current.status !== 'running') {
      return { ok: false, reason: 'Execution must be "running" before completing.' };
    }
    return {
      ok: true,
      state: {
        status: 'completed',
        startedAt: current.startedAt,
        completedAt: context.timestamp,
      },
    };
  }

  if (target === 'failed') {
    const startedAt = current.status === 'running' ? current.startedAt : context.timestamp;
    return {
      ok: true,
      state: {
        status: 'failed',
        startedAt,
        failedAt: context.timestamp,
        error: context.error ?? 'Execution failed',
      },
    };
  }

  if (target === 'cancelled') {
    return {
      ok: true,
      state: { status: 'cancelled', cancelledAt: context.timestamp, reason: context.reason },
    };
  }

  return {
    ok: false,
    reason: `Cannot transition execution back to "pending".`,
  };
}
