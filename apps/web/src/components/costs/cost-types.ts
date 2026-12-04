/**
 * @nexus/web - Cost & Budget UI Types
 * Phase 39 & 40
 */

export interface CostUiModelRate {
  readonly id: string;
  readonly modelName: string;
  readonly provider: string;
  readonly inputCostPer1kUsd: number;
  readonly outputCostPer1kUsd: number;
  readonly requestCostUsd: number;
  readonly isLocal: boolean;
}

export interface CostUiHistoryBucket {
  readonly period: string;
  readonly executionCount: number;
  readonly llmCost: number;
  readonly toolCost: number;
  readonly infrastructureCost: number;
  readonly totalCost: number;
  readonly totalTokens: number;
}

export interface CostUiProjection {
  readonly completedSteps: number;
  readonly totalPlannedSteps: number;
  readonly remainingSteps: number;
  readonly spentSoFarUsd: number;
  readonly estimatedRemainingUsd: number;
  readonly projectedTotalUsd: number;
}

export interface CostUiBudgetStatus {
  readonly id: string;
  readonly agentId: string | null;
  readonly monthlyLimitUsd: number;
  readonly effectiveLimitUsd: number;
  readonly currentSpendUsd: number;
  readonly remainingUsd: number;
  readonly projectedMonthlySpendUsd: number;
  readonly utilizationPct: number;
  readonly carryOver: boolean;
  readonly resetDayOfMonth: number;
  readonly periodMonth: string;
  readonly status: 'ok' | 'warning' | 'exceeded';
  readonly alertTriggered: boolean;
}
