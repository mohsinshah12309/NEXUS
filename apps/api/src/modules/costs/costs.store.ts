/**
 * @nexus/api - Cost Estimation Store Contract
 * Phase 39: Configurable Cost Models & Execution Cost History Persistence
 */

import type { CostModel, CostModelProvider } from '@nexus/shared';

export interface PersistedCostRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly executionId: string;
  readonly agentId: string | null;
  readonly modelName: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly llmCost: number;
  readonly toolCost: number;
  readonly infrastructureCost: number;
  readonly total: number;
  readonly currency: 'USD';
  readonly recordedAt: Date;
}

export interface UpsertCostModelInput {
  readonly organizationId: string;
  readonly modelName: string;
  readonly provider: CostModelProvider;
  readonly inputCostPer1kUsd: number;
  readonly outputCostPer1kUsd: number;
  readonly requestCostUsd: number;
  readonly isLocal: boolean;
  readonly updatedBy: string;
}

export interface InsertCostRecordInput {
  readonly organizationId: string;
  readonly executionId: string;
  readonly agentId?: string | null | undefined;
  readonly modelName: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly llmCost: number;
  readonly toolCost: number;
  readonly infrastructureCost: number;
  readonly total: number;
}

export interface ListCostRecordsFilter {
  readonly organizationId: string;
  readonly agentId?: string | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
}

export interface PersistedBudgetLimit {
  readonly id: string;
  readonly organizationId: string;
  readonly agentId: string | null;
  readonly scopeKey: string;
  readonly monthlyLimitUsd: number;
  readonly alertThresholdPct: number;
  readonly hardLimitPct: number;
  readonly carryOver: boolean;
  readonly carriedOverBalanceUsd: number;
  readonly resetDayOfMonth: number;
  readonly lastAlertSentPeriod: string | null;
  readonly webhookUrl: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface UpsertBudgetLimitInput {
  readonly organizationId: string;
  readonly agentId?: string | null | undefined;
  readonly monthlyLimitUsd: number;
  readonly alertThresholdPct: number;
  readonly hardLimitPct: number;
  readonly carryOver: boolean;
  readonly carriedOverBalanceUsd: number;
  readonly resetDayOfMonth: number;
  readonly webhookUrl?: string | null | undefined;
  readonly createdBy: string;
}

export interface ProviderUsageSummary {
  readonly recordedCalls?: number;
  readonly available: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly knownCostUsd: number;
  readonly pendingCalls: number;
  readonly estimatedCalls: number;
  readonly unpricedCalls: number;
  readonly complete: boolean;
}
export abstract class CostsStore {
  async getProviderUsageScoped(
    _organizationId: string,
    _executionId: string
  ): Promise<ProviderUsageSummary> {
    return {
      available: false,
      estimatedCalls: 0,
      inputTokens: 0,
      outputTokens: 0,
      knownCostUsd: 0,
      pendingCalls: 0,
      unpricedCalls: 0,
      complete: false,
    };
  }

  abstract listModelsScoped(organizationId: string): Promise<readonly CostModel[]>;

  abstract upsertModelScoped(input: UpsertCostModelInput): Promise<CostModel>;

  abstract insertCostRecordScoped(input: InsertCostRecordInput): Promise<PersistedCostRecord>;

  abstract listCostRecordsScoped(
    filter: ListCostRecordsFilter
  ): Promise<readonly PersistedCostRecord[]>;

  abstract listBudgetLimitsScoped(organizationId: string): Promise<readonly PersistedBudgetLimit[]>;

  abstract upsertBudgetLimitScoped(input: UpsertBudgetLimitInput): Promise<PersistedBudgetLimit>;

  abstract markBudgetAlertSentScoped(
    organizationId: string,
    budgetId: string,
    periodMonth: string
  ): Promise<void>;
}
