/**
 * @nexus/api - Executions Persistence Store Contract
 * Phase 32: Execution History Persistence (Immutable Steps & Soft Delete)
 */

import type { ExecutionStatus } from '@nexus/shared';

export interface ExecutionHistoryRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly workflowVersionId: string;
  readonly agentId: string | null;
  readonly status: ExecutionStatus;
  readonly input: Readonly<Record<string, unknown>>;
  readonly startedAt: Date;
  readonly completedAt: Date | null;
  readonly totalCost: number;
  readonly totalTokens: number;
  readonly deletedAt: Date | null;
}

export interface ExecutionStepHistoryRecord {
  readonly id: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly stepName: string;
  readonly agentId: string;
  readonly toolId: string | null;
  readonly input: unknown;
  readonly output: unknown;
  readonly status: ExecutionStatus;
  readonly durationMs: number;
  readonly retryCount: number;
  readonly error: string | null;
  readonly createdAt: Date;
}

export interface CreateExecutionRecordInput {
  readonly id?: string | undefined;
  readonly organizationId: string;
  readonly workflowVersionId: string;
  readonly agentId?: string | null | undefined;
  readonly status?: ExecutionStatus | undefined;
  readonly input?: Readonly<Record<string, unknown>> | undefined;
}

export interface AppendImmutableStepInput {
  readonly executionId: string;
  readonly organizationId: string;
  readonly stepName: string;
  readonly agentId: string;
  readonly toolId?: string | null | undefined;
  readonly input: unknown;
  readonly output: unknown;
  readonly status: ExecutionStatus;
  readonly durationMs: number;
  readonly retryCount: number;
  readonly error?: string | null | undefined;
  readonly costUsd?: number | undefined;
  readonly tokens?: number | undefined;
}

export interface ListExecutionsFilter {
  readonly organizationId: string;
  readonly agentId?: string | undefined;
  readonly workflowVersionId?: string | undefined;
  readonly status?: ExecutionStatus | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly includeDeleted?: boolean | undefined;
  readonly limit?: number | undefined;
}

export interface SearchExecutionsFilter {
  readonly organizationId: string;
  readonly query?: string | undefined;
  readonly agentId?: string | undefined;
  readonly status?: ExecutionStatus | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly includeDeleted?: boolean | undefined;
  readonly page: number;
  readonly limit: number;
}

export interface ExecutionSearchMatch {
  readonly record: ExecutionHistoryRecord;
  readonly matchedStepCount: number;
  readonly matchedSnippet: string | null;
}

export interface ExecutionStatsFilter {
  readonly organizationId: string;
  readonly agentId?: string | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
}

export interface ExecutionAggregateStats {
  readonly organizationId: string;
  readonly totalExecutions: number;
  readonly completedCount: number;
  readonly failedCount: number;
  readonly runningCount: number;
  readonly pendingApprovalCount: number;
  readonly successRate: number;
  readonly averageDurationMs: number;
  readonly totalCostUsd: number;
  readonly averageCostUsd: number;
  readonly totalTokens: number;
}

export interface UpdateExecutionStatusInput {
  readonly organizationId: string;
  readonly executionId: string;
  readonly status: ExecutionStatus;
  readonly input?: Readonly<Record<string, unknown>> | undefined;
  readonly totalCost?: number | undefined;
  readonly totalTokens?: number | undefined;
  readonly completedAt?: Date | null | undefined;
}

/**
 * Persistence contract for Phase 32 Execution History.
 * Intentionally provides INSERT-only step recording (no update/delete APIs on execution_steps).
 */
export interface RelayTraceEvent {
  readonly name: string;
  readonly at: Date;
}
export abstract class ExecutionsStore {
  async listRelayTraceEvents(
    _organizationId: string,
    _executionId: string
  ): Promise<readonly RelayTraceEvent[]> {
    return [];
  }

  abstract createExecutionScoped(
    input: CreateExecutionRecordInput
  ): Promise<ExecutionHistoryRecord>;

  abstract findExecutionByIdScoped(
    organizationId: string,
    executionId: string,
    includeDeleted?: boolean
  ): Promise<ExecutionHistoryRecord | undefined>;

  abstract listExecutionsScoped(
    filter: ListExecutionsFilter
  ): Promise<readonly ExecutionHistoryRecord[]>;

  abstract updateExecutionStatusScoped(
    input: UpdateExecutionStatusInput
  ): Promise<ExecutionHistoryRecord | undefined>;

  abstract appendImmutableStepScoped(
    input: AppendImmutableStepInput
  ): Promise<ExecutionStepHistoryRecord | undefined>;

  abstract listStepsByExecutionScoped(
    organizationId: string,
    executionId: string
  ): Promise<readonly ExecutionStepHistoryRecord[]>;

  abstract softDeleteExecutionScoped(
    organizationId: string,
    executionId: string,
    deletedAt?: Date
  ): Promise<ExecutionHistoryRecord | undefined>;

  abstract pruneExpiredExecutionsScoped(
    organizationId: string,
    cutoffDate: Date,
    dryRun: boolean
  ): Promise<number>;

  abstract searchExecutionsScoped(filter: SearchExecutionsFilter): Promise<{
    readonly items: readonly ExecutionSearchMatch[];
    readonly total: number;
  }>;

  abstract getExecutionStatsScoped(filter: ExecutionStatsFilter): Promise<ExecutionAggregateStats>;
}
