import 'reflect-metadata';
import crypto from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  type AuthenticatedUser,
  type CostModel,
  calculateExecutionStepBreakdown,
  formatUsd4,
  projectRemainingExecutionCost,
} from '@nexus/shared';

import { CostsController } from './costs.controller';
import { CostsService } from './costs.service';
import {
  CostsStore,
  type InsertCostRecordInput,
  type ListCostRecordsFilter,
  type PersistedCostRecord,
  type UpsertCostModelInput,
} from './costs.store';

class InMemoryCostsStore extends CostsStore {
  private readonly customModels = new Map<string, CostModel>();
  private readonly records: PersistedCostRecord[] = [];

  async listModelsScoped(organizationId: string): Promise<readonly CostModel[]> {
    return [...this.customModels.values()].filter((m) => m.organizationId === organizationId);
  }

  async upsertModelScoped(input: UpsertCostModelInput): Promise<CostModel> {
    const key = `${input.organizationId}:${input.modelName.trim().toLowerCase()}`;
    const saved: CostModel = {
      id: this.customModels.get(key)?.id ?? crypto.randomUUID(),
      organizationId: input.organizationId,
      modelName: input.modelName.trim(),
      provider: input.provider,
      inputCostPer1kUsd: input.inputCostPer1kUsd,
      outputCostPer1kUsd: input.outputCostPer1kUsd,
      requestCostUsd: input.requestCostUsd,
      isLocal: input.isLocal,
      updatedAt: new Date(),
    };
    this.customModels.set(key, saved);
    return saved;
  }

  async insertCostRecordScoped(input: InsertCostRecordInput): Promise<PersistedCostRecord> {
    const row: PersistedCostRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      executionId: input.executionId,
      agentId: input.agentId ?? null,
      modelName: input.modelName,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      llmCost: input.llmCost,
      toolCost: input.toolCost,
      infrastructureCost: input.infrastructureCost,
      total: input.total,
      currency: 'USD',
      recordedAt: new Date(),
    };
    this.records.push(row);
    return row;
  }

  async listCostRecordsScoped(
    filter: ListCostRecordsFilter
  ): Promise<readonly PersistedCostRecord[]> {
    return this.records.filter((r) => {
      if (r.organizationId !== filter.organizationId) return false;
      if (filter.agentId !== undefined && r.agentId !== filter.agentId) return false;
      if (filter.from !== undefined && r.recordedAt < filter.from) return false;
      if (filter.to !== undefined && r.recordedAt > filter.to) return false;
      return true;
    });
  }
}

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER: AuthenticatedUser = {
  userId: '22222222-2222-4222-8222-222222222222',
  email: 'finops@nexus.dev',
  organizationId: ORG_ID,
  roles: ['org-admin'],
  permissions: ['executions:read', 'executions:write', 'settings:write'],
};

describe('Phase 39 Cost Estimation Module unit tests', () => {
  it('calculates per-model USD costs (gpt-4o, claude-3-sonnet, llama3.1:8b=$0 local) to 4 decimals and projects remaining steps', async () => {
    const store = new InMemoryCostsStore();
    const service = new CostsService(store);
    const controller = new CostsController(service);

    const models = await controller.listModels(USER);
    expect(models.items.map((m) => m.modelName)).toEqual([
      'gpt-4o',
      'claude-3-sonnet',
      'llama3.1:8b',
    ]);

    const gptEstimate = await controller.estimateCost(USER, undefined, {
      modelName: 'gpt-4o',
      inputTokens: 2000,
      outputTokens: 500,
      toolCostUsd: 0.0025,
      infrastructureCostUsd: 0.001,
      completedSteps: 2,
      totalPlannedSteps: 5,
    });
    // gpt-4o: 2k*0.0025 + 0.5k*0.01 = 0.0100 USD LLM + 0.0025 + 0.0010 = 0.0135
    expect(gptEstimate.stepCost.llmCost).toBe(0.01);
    expect(gptEstimate.stepCost.total).toBe(0.0135);
    expect(gptEstimate.projection.remainingSteps).toBe(3);
    expect(gptEstimate.projection.projectedTotalUsd).toBe(0.0338);

    const claudeBreakdown = calculateExecutionStepBreakdown({
      modelName: 'claude-3-sonnet',
      inputTokens: 1000,
      outputTokens: 1000,
    });
    expect(claudeBreakdown.llmCost).toBe(0.018);
    expect(formatUsd4(claudeBreakdown.total)).toBe('$0.0180');

    const localLlamaEstimate = await controller.estimateCost(USER, undefined, {
      modelName: 'llama3.1:8b',
      inputTokens: 15000,
      outputTokens: 4000,
      toolCostUsd: 0,
      infrastructureCostUsd: 0,
      completedSteps: 1,
      totalPlannedSteps: 4,
    });
    expect(localLlamaEstimate.stepCost.llmCost).toBe(0);
    expect(localLlamaEstimate.stepCost.total).toBe(0);
    expect(localLlamaEstimate.projection.projectedTotalUsd).toBe(0);

    // Override model pricing per org
    await controller.upsertModelPricing(USER, 'gpt-4o', {
      provider: 'openai',
      inputCostPer1kUsd: 0.005,
      outputCostPer1kUsd: 0.02,
      requestCostUsd: 0.001,
      isLocal: false,
    });

    const recorded = await controller.recordExecutionCost(USER, undefined, {
      executionId: '33333333-3333-4333-8333-333333333333',
      agentId: '44444444-4444-4444-8444-444444444444',
      modelName: 'gpt-4o',
      inputTokens: 1000,
      outputTokens: 1000,
      toolCostUsd: 0.002,
      infrastructureCostUsd: 0.001,
    });
    // Custom gpt-4o: 0.005 + 0.02 + 0.001 = 0.0260 LLM + 0.002 + 0.001 = 0.0290
    expect(recorded.llmCost).toBe(0.026);
    expect(recorded.total).toBe(0.029);

    const dailyHistory = await controller.getCostHistory(USER, { granularity: 'daily' });
    expect(dailyHistory.totalCostUsd).toBe(0.029);
    expect(dailyHistory.buckets).toHaveLength(1);
    expect(dailyHistory.buckets[0]?.executionCount).toBe(1);

    const monthlyHistory = await controller.getCostHistory(USER, { granularity: 'monthly' });
    expect(monthlyHistory.buckets[0]?.period).toMatch(/^\d{4}-\d{2}$/);

    expect(
      projectRemainingExecutionCost({
        completedSteps: 2,
        totalPlannedSteps: 5,
        spentSoFarUsd: 0.0135,
      }).estimatedRemainingUsd
    ).toBe(0.0203);
  });
});
