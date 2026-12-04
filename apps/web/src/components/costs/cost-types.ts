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
