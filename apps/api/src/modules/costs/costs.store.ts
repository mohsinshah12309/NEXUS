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

export abstract class CostsStore {
  abstract listModelsScoped(organizationId: string): Promise<readonly CostModel[]>;

  abstract upsertModelScoped(input: UpsertCostModelInput): Promise<CostModel>;

  abstract insertCostRecordScoped(input: InsertCostRecordInput): Promise<PersistedCostRecord>;

  abstract listCostRecordsScoped(
    filter: ListCostRecordsFilter
  ): Promise<readonly PersistedCostRecord[]>;
}
