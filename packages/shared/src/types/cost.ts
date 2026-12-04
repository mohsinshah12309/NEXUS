/**
 * @nexus/shared - Cost Governance & Budget Domain Types
 * Phase 6 & Phase 39: Model Pricing, Execution Cost Calculation & Projection (USD 4 decimals)
 */

import type { AgentId, BudgetLimitId, ExecutionId, OrganizationId } from './common';

export type CostModelProvider = 'openai' | 'anthropic' | 'ollama' | 'custom';

export interface CostModel {
  readonly id: string;
  readonly organizationId?: OrganizationId | string | undefined;
  readonly modelName: string;
  readonly provider: CostModelProvider;
  readonly inputCostPer1kUsd: number;
  readonly outputCostPer1kUsd: number;
  readonly requestCostUsd: number;
  readonly isLocal: boolean;
  readonly updatedAt?: Date | undefined;
}

export const DEFAULT_COST_MODELS: readonly CostModel[] = [
  {
    id: 'default-gpt-4o',
    modelName: 'gpt-4o',
    provider: 'openai',
    inputCostPer1kUsd: 0.0025,
    outputCostPer1kUsd: 0.01,
    requestCostUsd: 0,
    isLocal: false,
  },
  {
    id: 'default-claude-3-sonnet',
    modelName: 'claude-3-sonnet',
    provider: 'anthropic',
    inputCostPer1kUsd: 0.003,
    outputCostPer1kUsd: 0.015,
    requestCostUsd: 0,
    isLocal: false,
  },
  {
    id: 'default-llama3.1-8b',
    modelName: 'llama3.1:8b',
    provider: 'ollama',
    inputCostPer1kUsd: 0,
    outputCostPer1kUsd: 0,
    requestCostUsd: 0,
    isLocal: true,
  },
] as const;

export interface CostRecord {
  readonly executionId: ExecutionId | string;
  readonly organizationId?: OrganizationId | string | undefined;
  readonly llmCost: number;
  readonly toolCost: number;
  readonly infrastructureCost: number;
  readonly total: number;
  readonly currency: 'USD';
}

export interface CostProjection {
  readonly completedSteps: number;
  readonly totalPlannedSteps: number;
  readonly remainingSteps: number;
  readonly spentSoFarUsd: number;
  readonly estimatedRemainingUsd: number;
  readonly projectedTotalUsd: number;
  readonly currency: 'USD';
}

export interface BudgetLimit {
  readonly id: BudgetLimitId | string;
  readonly organizationId: OrganizationId | string;
  readonly agentId?: AgentId | string | undefined;
  readonly monthlyLimitUsd: number;
  readonly currentSpendUsd: number;
  readonly alertThresholdPct: number;
  readonly hardLimitPct: number;
  readonly carryOver: boolean;
  readonly resetDayOfMonth: number;
}

export function roundUsd4(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 0;
  }
  return Number(amount.toFixed(4));
}

export function formatUsd4(amount: number): string {
  return `$${roundUsd4(amount).toFixed(4)}`;
}

export function resolveCostModel(
  modelName: string,
  customModels: readonly CostModel[] = []
): CostModel {
  const normalized = modelName.trim().toLowerCase();
  const custom = customModels.find((m) => m.modelName.trim().toLowerCase() === normalized);
  if (custom !== undefined) {
    return custom;
  }
  const builtIn = DEFAULT_COST_MODELS.find((m) => m.modelName.trim().toLowerCase() === normalized);
  if (builtIn !== undefined) {
    return builtIn;
  }
  return {
    id: `fallback-${normalized || 'custom'}`,
    modelName,
    provider: 'custom',
    inputCostPer1kUsd: 0.002,
    outputCostPer1kUsd: 0.008,
    requestCostUsd: 0,
    isLocal: false,
  };
}

export function calculateLlmCostUsd(input: {
  readonly modelName: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly customModels?: readonly CostModel[] | undefined;
}): number {
  const model = resolveCostModel(input.modelName, input.customModels);
  if (model.isLocal) {
    return 0;
  }
  const safeInputTokens = Math.max(0, input.inputTokens);
  const safeOutputTokens = Math.max(0, input.outputTokens);
  const raw =
    (safeInputTokens / 1000) * model.inputCostPer1kUsd +
    (safeOutputTokens / 1000) * model.outputCostPer1kUsd +
    model.requestCostUsd;
  return roundUsd4(raw);
}

export function calculateExecutionStepBreakdown(input: {
  readonly modelName: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly toolCostUsd?: number | undefined;
  readonly infrastructureCostUsd?: number | undefined;
  readonly customModels?: readonly CostModel[] | undefined;
}): Omit<CostRecord, 'executionId' | 'organizationId'> {
  const llmCost = calculateLlmCostUsd({
    modelName: input.modelName,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    customModels: input.customModels,
  });
  const toolCost = roundUsd4(input.toolCostUsd ?? 0);
  const infrastructureCost = roundUsd4(input.infrastructureCostUsd ?? 0);
  const total = roundUsd4(llmCost + toolCost + infrastructureCost);

  return {
    llmCost,
    toolCost,
    infrastructureCost,
    total,
    currency: 'USD',
  };
}

export function projectRemainingExecutionCost(input: {
  readonly completedSteps: number;
  readonly totalPlannedSteps: number;
  readonly spentSoFarUsd: number;
}): CostProjection {
  const completedSteps = Math.max(0, input.completedSteps);
  const totalPlannedSteps = Math.max(completedSteps, input.totalPlannedSteps);
  const remainingSteps = Math.max(0, totalPlannedSteps - completedSteps);
  const spentSoFarUsd = roundUsd4(input.spentSoFarUsd);
  const averagePerStep = completedSteps > 0 ? spentSoFarUsd / completedSteps : 0;
  const estimatedRemainingUsd = roundUsd4(averagePerStep * remainingSteps);
  const projectedTotalUsd = roundUsd4(spentSoFarUsd + estimatedRemainingUsd);

  return {
    completedSteps,
    totalPlannedSteps,
    remainingSteps,
    spentSoFarUsd,
    estimatedRemainingUsd,
    projectedTotalUsd,
    currency: 'USD',
  };
}
