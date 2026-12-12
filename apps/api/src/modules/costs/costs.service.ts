/**
 * @nexus/api - Cost Estimation & Projection Service
 * Phase 39: Configurable Per-Model Pricing, Real-Time Cost Calculation, Step Projection & Org History
 */

import { Injectable } from '@nestjs/common';

import type {
  CostHistoryBucketDTO,
  CostHistoryQueryDTO,
  CostHistoryResponseDTO,
  CostModelDTO,
  CostRecordResponseDTO,
  EstimateCostRequestDTO,
  EstimateCostResponseDTO,
  RecordCostEntryRequestDTO,
  UpsertCostModelRequestDTO,
} from '@nexus/contracts';
import {
  type CostModel,
  DEFAULT_COST_MODELS,
  calculateExecutionStepBreakdown,
  projectRemainingExecutionCost,
  roundUsd4,
} from '@nexus/shared';

import { CostsStore, type PersistedCostRecord, type ProviderUsageSummary } from './costs.store';

function toCostModelDto(model: CostModel): CostModelDTO {
  return {
    id: model.id,
    ...(model.organizationId !== undefined ? { organizationId: model.organizationId } : {}),
    modelName: model.modelName,
    provider: model.provider,
    inputCostPer1kUsd: model.inputCostPer1kUsd,
    outputCostPer1kUsd: model.outputCostPer1kUsd,
    requestCostUsd: model.requestCostUsd,
    isLocal: model.isLocal,
  };
}

function toCostRecordDto(record: PersistedCostRecord): CostRecordResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    executionId: record.executionId,
    agentId: record.agentId,
    modelName: record.modelName,
    inputTokens: record.inputTokens,
    outputTokens: record.outputTokens,
    llmCost: roundUsd4(record.llmCost),
    toolCost: roundUsd4(record.toolCost),
    infrastructureCost: roundUsd4(record.infrastructureCost),
    total: roundUsd4(record.total),
    currency: 'USD',
    recordedAt: record.recordedAt.toISOString(),
  };
}

function mergeEffectiveModels(customModels: readonly CostModel[]): CostModel[] {
  const byName = new Map<string, CostModel>();
  for (const builtIn of DEFAULT_COST_MODELS) {
    byName.set(builtIn.modelName.trim().toLowerCase(), builtIn);
  }
  for (const custom of customModels) {
    byName.set(custom.modelName.trim().toLowerCase(), custom);
  }
  return [...byName.values()];
}

function formatPeriodKey(date: Date, granularity: 'daily' | 'monthly'): string {
  const iso = date.toISOString();
  return granularity === 'monthly' ? iso.slice(0, 7) : iso.slice(0, 10);
}

@Injectable()
export class CostsService {
  constructor(private readonly costsStore: CostsStore) {}

  getProviderUsage(organizationId: string, executionId: string): Promise<ProviderUsageSummary> {
    return this.costsStore.getProviderUsageScoped(organizationId, executionId);
  }

  async listModels(organizationId: string): Promise<readonly CostModelDTO[]> {
    const customModels = await this.costsStore.listModelsScoped(organizationId);
    return mergeEffectiveModels(customModels).map(toCostModelDto);
  }

  async upsertModelPricing(params: {
    readonly organizationId: string;
    readonly modelName: string;
    readonly userId: string;
    readonly dto: UpsertCostModelRequestDTO;
  }): Promise<CostModelDTO> {
    const saved = await this.costsStore.upsertModelScoped({
      organizationId: params.organizationId,
      modelName: params.modelName,
      provider: params.dto.provider,
      inputCostPer1kUsd: params.dto.inputCostPer1kUsd,
      outputCostPer1kUsd: params.dto.outputCostPer1kUsd,
      requestCostUsd: params.dto.requestCostUsd,
      isLocal: params.dto.isLocal,
      updatedBy: params.userId,
    });
    return toCostModelDto(saved);
  }

  async estimateAndProjectCost(
    organizationId: string,
    dto: EstimateCostRequestDTO
  ): Promise<EstimateCostResponseDTO> {
    const customModels = await this.costsStore.listModelsScoped(organizationId);
    const breakdown = calculateExecutionStepBreakdown({
      modelName: dto.modelName,
      inputTokens: dto.inputTokens,
      outputTokens: dto.outputTokens,
      toolCostUsd: dto.toolCostUsd,
      infrastructureCostUsd: dto.infrastructureCostUsd,
      customModels,
    });

    const projection = projectRemainingExecutionCost({
      completedSteps: dto.completedSteps,
      totalPlannedSteps: dto.totalPlannedSteps,
      spentSoFarUsd: dto.spentSoFarUsd ?? breakdown.total,
    });

    return {
      modelName: dto.modelName,
      currency: 'USD',
      stepCost: {
        llmCost: breakdown.llmCost,
        toolCost: breakdown.toolCost,
        infrastructureCost: breakdown.infrastructureCost,
        total: breakdown.total,
      },
      projection,
    };
  }

  async recordExecutionCost(
    organizationId: string,
    dto: RecordCostEntryRequestDTO
  ): Promise<CostRecordResponseDTO> {
    const customModels = await this.costsStore.listModelsScoped(organizationId);
    const breakdown = calculateExecutionStepBreakdown({
      modelName: dto.modelName,
      inputTokens: dto.inputTokens,
      outputTokens: dto.outputTokens,
      toolCostUsd: dto.toolCostUsd,
      infrastructureCostUsd: dto.infrastructureCostUsd,
      customModels,
    });

    const inserted = await this.costsStore.insertCostRecordScoped({
      organizationId,
      executionId: dto.executionId,
      agentId: dto.agentId ?? null,
      modelName: dto.modelName,
      inputTokens: dto.inputTokens,
      outputTokens: dto.outputTokens,
      llmCost: breakdown.llmCost,
      toolCost: breakdown.toolCost,
      infrastructureCost: breakdown.infrastructureCost,
      total: breakdown.total,
    });

    return toCostRecordDto(inserted);
  }

  async getCostHistory(
    organizationId: string,
    query: CostHistoryQueryDTO
  ): Promise<CostHistoryResponseDTO> {
    const records = await this.costsStore.listCostRecordsScoped({
      organizationId,
      agentId: query.agentId,
      from: query.from !== undefined ? new Date(query.from) : undefined,
      to: query.to !== undefined ? new Date(query.to) : undefined,
    });

    const buckets = new Map<
      string,
      {
        executionIds: Set<string>;
        llmCost: number;
        toolCost: number;
        infrastructureCost: number;
        totalCost: number;
        totalTokens: number;
      }
    >();

    let grandTotal = 0;

    for (const row of records) {
      const period = formatPeriodKey(row.recordedAt, query.granularity);
      const entry = buckets.get(period) ?? {
        executionIds: new Set<string>(),
        llmCost: 0,
        toolCost: 0,
        infrastructureCost: 0,
        totalCost: 0,
        totalTokens: 0,
      };
      entry.executionIds.add(row.executionId);
      entry.llmCost = roundUsd4(entry.llmCost + row.llmCost);
      entry.toolCost = roundUsd4(entry.toolCost + row.toolCost);
      entry.infrastructureCost = roundUsd4(entry.infrastructureCost + row.infrastructureCost);
      entry.totalCost = roundUsd4(entry.totalCost + row.total);
      entry.totalTokens += row.inputTokens + row.outputTokens;
      buckets.set(period, entry);
      grandTotal = roundUsd4(grandTotal + row.total);
    }

    const sortedBuckets: CostHistoryBucketDTO[] = [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, val]) => ({
        period,
        executionCount: val.executionIds.size,
        llmCost: roundUsd4(val.llmCost),
        toolCost: roundUsd4(val.toolCost),
        infrastructureCost: roundUsd4(val.infrastructureCost),
        totalCost: roundUsd4(val.totalCost),
        totalTokens: val.totalTokens,
      }));

    return {
      organizationId,
      granularity: query.granularity,
      currency: 'USD',
      totalCostUsd: roundUsd4(grandTotal),
      buckets: sortedBuckets,
    };
  }
}
