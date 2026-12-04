import 'reflect-metadata';
import crypto from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import {
  type AuthenticatedUser,
  type CostModel,
  calculateExecutionStepBreakdown,
  formatUsd4,
  projectRemainingExecutionCost,
} from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';

import { BudgetsService } from './budgets.service';
import { CostsController } from './costs.controller';
import { CostsService } from './costs.service';
import {
  CostsStore,
  type InsertCostRecordInput,
  type ListCostRecordsFilter,
  type PersistedBudgetLimit,
  type PersistedCostRecord,
  type UpsertBudgetLimitInput,
  type UpsertCostModelInput,
} from './costs.store';

class InMemoryCostsStore extends CostsStore {
  private readonly customModels = new Map<string, CostModel>();
  private readonly records: PersistedCostRecord[] = [];
  private readonly budgets = new Map<string, PersistedBudgetLimit>();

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

  async listBudgetLimitsScoped(organizationId: string): Promise<readonly PersistedBudgetLimit[]> {
    return [...this.budgets.values()].filter((b) => b.organizationId === organizationId);
  }

  async upsertBudgetLimitScoped(input: UpsertBudgetLimitInput): Promise<PersistedBudgetLimit> {
    const scopeKey = input.agentId !== undefined && input.agentId !== null ? input.agentId : 'org';
    const mapKey = `${input.organizationId}:${scopeKey}`;
    const saved: PersistedBudgetLimit = {
      id: this.budgets.get(mapKey)?.id ?? crypto.randomUUID(),
      organizationId: input.organizationId,
      agentId: input.agentId ?? null,
      scopeKey,
      monthlyLimitUsd: input.monthlyLimitUsd,
      alertThresholdPct: input.alertThresholdPct,
      hardLimitPct: input.hardLimitPct,
      carryOver: input.carryOver,
      carriedOverBalanceUsd: input.carriedOverBalanceUsd,
      resetDayOfMonth: input.resetDayOfMonth,
      lastAlertSentPeriod: this.budgets.get(mapKey)?.lastAlertSentPeriod ?? null,
      webhookUrl: input.webhookUrl ?? null,
      createdAt: this.budgets.get(mapKey)?.createdAt ?? new Date(),
      updatedAt: new Date(),
    };
    this.budgets.set(mapKey, saved);
    return saved;
  }

  async markBudgetAlertSentScoped(
    organizationId: string,
    budgetId: string,
    periodMonth: string
  ): Promise<void> {
    for (const [key, value] of this.budgets.entries()) {
      if (value.organizationId === organizationId && value.id === budgetId) {
        this.budgets.set(key, { ...value, lastAlertSentPeriod: periodMonth });
      }
    }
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
    const budgetsService = new BudgetsService(store);
    const controller = new CostsController(service, budgetsService);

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

describe('Phase 40 Organization Budget Enforcement unit tests', () => {
  it('dispatches 80% warning alert, blocks new executions at 100% with HTTP 402, allows in-progress executions, and honors carry-over', async () => {
    const store = new InMemoryCostsStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-budget-1' });
    const budgetsService = new BudgetsService(store, {
      recordSecurityEvent,
    } as unknown as AuditService);
    const costsService = new CostsService(store);
    const controller = new CostsController(costsService, budgetsService);

    await controller.upsertBudget(
      USER,
      {
        monthlyLimitUsd: 1,
        alertThresholdPct: 80,
        hardLimitPct: 100,
        carryOver: false,
        carriedOverBalanceUsd: 0.5,
        resetDayOfMonth: 1,
        webhookUrl: 'https://hooks.nexus.dev/budget-alert',
      },
      { ip: '127.0.0.1' }
    );

    // Spend $0.85 -> 85% utilization -> alert triggered, still allowed
    await store.insertCostRecordScoped({
      organizationId: ORG_ID,
      executionId: '66666666-6666-4666-8666-666666666666',
      modelName: 'gpt-4o',
      inputTokens: 10000,
      outputTokens: 10000,
      llmCost: 0.85,
      toolCost: 0,
      infrastructureCost: 0,
      total: 0.85,
    });

    const warnCheck = await controller.checkBudget(USER, undefined, {
      operation: 'new_execution',
      estimatedAdditionalCostUsd: 0,
    });
    expect(warnCheck.allowed).toBe(true);
    expect(warnCheck.status).toBe('warning');
    expect(warnCheck.alertTriggered).toBe(true);
    expect(budgetsService.dispatchedAlerts).toHaveLength(1);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BUDGET_THRESHOLD_WARNING' })
    );

    // Spend another $0.15 -> $1.00 -> 100% hard limit reached
    await store.insertCostRecordScoped({
      organizationId: ORG_ID,
      executionId: '77777777-7777-4777-8777-777777777777',
      modelName: 'gpt-4o',
      inputTokens: 5000,
      outputTokens: 5000,
      llmCost: 0.15,
      toolCost: 0,
      infrastructureCost: 0,
      total: 0.15,
    });

    await expect(
      budgetsService.assertCanStartExecution({
        organizationId: ORG_ID,
        actorUserId: USER.userId,
        actorEmail: USER.email,
      })
    ).rejects.toThrow('budget hard limit (100%) reached');

    // In-progress execution step allowed to finish even at 100%
    const inProgressCheck = await controller.checkBudget(USER, undefined, {
      operation: 'llm_call',
      executionId: '66666666-6666-4666-8666-666666666666',
      estimatedAdditionalCostUsd: 0.02,
    });
    expect(inProgressCheck.allowed).toBe(true);
    expect(inProgressCheck.inProgressAllowed).toBe(true);
    expect(inProgressCheck.status).toBe('exceeded');

    // Enabling carryOver adds carriedOverBalanceUsd ($0.50) -> effective limit $1.50 -> allowed again
    const updatedWithCarryOver = await controller.upsertBudget(
      USER,
      {
        monthlyLimitUsd: 1,
        alertThresholdPct: 80,
        hardLimitPct: 100,
        carryOver: true,
        carriedOverBalanceUsd: 0.5,
        resetDayOfMonth: 1,
      },
      { ip: '127.0.0.1' }
    );
    expect(updatedWithCarryOver.effectiveLimitUsd).toBe(1.5);
    expect(updatedWithCarryOver.remainingUsd).toBe(0.5);
    expect(updatedWithCarryOver.status).toBe('ok');
  });
});
