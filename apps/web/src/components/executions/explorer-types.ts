/**
 * @nexus/web - Execution Explorer UI Types
 * Phase 38: Execution Explorer API & Dashboard Types
 */

export interface ExplorerExecutionItem {
  readonly id: string;
  readonly workflowVersionId: string;
  readonly organizationId: string;
  readonly agentId: string | null;
  readonly status: string;
  readonly startedAt: string;
  readonly completedAt?: string | undefined;
  readonly totalCost: number;
  readonly totalTokens: number;
  readonly matchedStepCount: number;
  readonly matchedSnippet: string | null;
}

export interface ExplorerStatsSummary {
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
