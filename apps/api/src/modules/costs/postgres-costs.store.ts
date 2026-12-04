/**
 * @nexus/api - PostgreSQL Cost Estimation Store (Drizzle ORM)
 * Phase 39: Persists per-organization model pricing overrides & execution cost records
 */

import { Injectable } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';

import {
  type BudgetLimitRow,
  type CostModel,
  type CostModelRow,
  type CostRecordRow,
  budgetLimits,
  costModels,
  costRecords,
  executions,
  roundUsd4,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type InsertCostRecordInput,
  type ListCostRecordsFilter,
  type PersistedBudgetLimit,
  type PersistedCostRecord,
  type UpsertBudgetLimitInput,
  type UpsertCostModelInput,
  CostsStore,
} from './costs.store';

function mapCostModelRow(row: CostModelRow): CostModel {
  return {
    id: row.id,
    organizationId: row.organizationId,
    modelName: row.modelName,
    provider: row.provider,
    inputCostPer1kUsd: Number(row.inputCostPer1kUsd),
    outputCostPer1kUsd: Number(row.outputCostPer1kUsd),
    requestCostUsd: Number(row.requestCostUsd),
    isLocal: row.isLocal,
    updatedAt: row.updatedAt,
  };
}

function mapCostRecordRow(row: CostRecordRow): PersistedCostRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    executionId: row.executionId,
    agentId: row.agentId,
    modelName: row.modelName,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    llmCost: roundUsd4(Number(row.llmCostUsd)),
    toolCost: roundUsd4(Number(row.toolCostUsd)),
    infrastructureCost: roundUsd4(Number(row.infrastructureCostUsd)),
    total: roundUsd4(Number(row.totalCostUsd)),
    currency: 'USD',
    recordedAt: row.recordedAt,
  };
}

function mapBudgetLimitRow(row: BudgetLimitRow): PersistedBudgetLimit {
  return {
    id: row.id,
    organizationId: row.organizationId,
    agentId: row.agentId,
    scopeKey: row.scopeKey,
    monthlyLimitUsd: roundUsd4(Number(row.monthlyLimitUsd)),
    alertThresholdPct: row.alertThresholdPct,
    hardLimitPct: row.hardLimitPct,
    carryOver: row.carryOver,
    carriedOverBalanceUsd: roundUsd4(Number(row.carriedOverBalanceUsd)),
    resetDayOfMonth: row.resetDayOfMonth,
    lastAlertSentPeriod: row.lastAlertSentPeriod,
    webhookUrl: row.webhookUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class PostgresCostsStore extends TenantScopedPgRepository implements CostsStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async listModelsScoped(organizationId: string): Promise<readonly CostModel[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select()
      .from(costModels)
      .where(this.scopeWhere(costModels.organizationId, scopedOrgId))
      .orderBy(asc(costModels.modelName));

    return rows.map(mapCostModelRow);
  }

  async upsertModelScoped(input: UpsertCostModelInput): Promise<CostModel> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const normalizedName = input.modelName.trim();

    const rows = await db
      .insert(costModels)
      .values({
        organizationId: scopedOrgId,
        modelName: normalizedName,
        provider: input.provider,
        inputCostPer1kUsd: input.inputCostPer1kUsd.toFixed(6),
        outputCostPer1kUsd: input.outputCostPer1kUsd.toFixed(6),
        requestCostUsd: input.requestCostUsd.toFixed(6),
        isLocal: input.isLocal,
        updatedBy: input.updatedBy,
      })
      .onConflictDoUpdate({
        target: [costModels.organizationId, costModels.modelName],
        set: {
          provider: input.provider,
          inputCostPer1kUsd: input.inputCostPer1kUsd.toFixed(6),
          outputCostPer1kUsd: input.outputCostPer1kUsd.toFixed(6),
          requestCostUsd: input.requestCostUsd.toFixed(6),
          isLocal: input.isLocal,
          updatedBy: input.updatedBy,
          updatedAt: new Date(),
        },
      })
      .returning();

    const saved = rows[0];
    if (saved === undefined) {
      throw new Error(`Failed to persist cost model "${normalizedName}"`);
    }
    return mapCostModelRow(saved);
  }

  async insertCostRecordScoped(input: InsertCostRecordInput): Promise<PersistedCostRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    return db.transaction(async (tx) => {
      const inserted = await tx
        .insert(costRecords)
        .values({
          organizationId: scopedOrgId,
          executionId: input.executionId,
          agentId: input.agentId ?? null,
          modelName: input.modelName,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          llmCostUsd: roundUsd4(input.llmCost).toFixed(4),
          toolCostUsd: roundUsd4(input.toolCost).toFixed(4),
          infrastructureCostUsd: roundUsd4(input.infrastructureCost).toFixed(4),
          totalCostUsd: roundUsd4(input.total).toFixed(4),
          currency: 'USD',
        })
        .returning();

      const record = inserted[0];
      if (record === undefined) {
        throw new Error('Failed to insert execution cost record');
      }

      const addTotal = roundUsd4(input.total).toFixed(4);
      const addTokens = Math.max(0, input.inputTokens + input.outputTokens);
      await tx
        .update(executions)
        .set({
          totalCost: sql`${executions.totalCost} + ${addTotal}::numeric`,
          totalTokens: sql`${executions.totalTokens} + ${addTokens}`,
        })
        .where(
          and(eq(executions.organizationId, scopedOrgId), eq(executions.id, input.executionId))
        );

      return mapCostRecordRow(record);
    });
  }

  async listCostRecordsScoped(
    filter: ListCostRecordsFilter
  ): Promise<readonly PersistedCostRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(filter.organizationId);
    const conditions: SQL<unknown>[] = [];

    if (filter.agentId !== undefined) {
      conditions.push(eq(costRecords.agentId, filter.agentId));
    }
    if (filter.from !== undefined) {
      conditions.push(gte(costRecords.recordedAt, filter.from));
    }
    if (filter.to !== undefined) {
      conditions.push(lte(costRecords.recordedAt, filter.to));
    }

    const rows = await db
      .select()
      .from(costRecords)
      .where(this.scopeWhere(costRecords.organizationId, scopedOrgId, ...conditions))
      .orderBy(desc(costRecords.recordedAt), desc(costRecords.id));

    return rows.map(mapCostRecordRow);
  }

  async listBudgetLimitsScoped(organizationId: string): Promise<readonly PersistedBudgetLimit[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select()
      .from(budgetLimits)
      .where(this.scopeWhere(budgetLimits.organizationId, scopedOrgId))
      .orderBy(asc(budgetLimits.scopeKey));
    return rows.map(mapBudgetLimitRow);
  }

  async upsertBudgetLimitScoped(input: UpsertBudgetLimitInput): Promise<PersistedBudgetLimit> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const scopeKey = input.agentId !== undefined && input.agentId !== null ? input.agentId : 'org';

    const rows = await db
      .insert(budgetLimits)
      .values({
        organizationId: scopedOrgId,
        agentId: input.agentId ?? null,
        scopeKey,
        monthlyLimitUsd: roundUsd4(input.monthlyLimitUsd).toFixed(4),
        alertThresholdPct: input.alertThresholdPct,
        hardLimitPct: input.hardLimitPct,
        carryOver: input.carryOver,
        carriedOverBalanceUsd: roundUsd4(input.carriedOverBalanceUsd).toFixed(4),
        resetDayOfMonth: input.resetDayOfMonth,
        webhookUrl: input.webhookUrl ?? null,
        createdBy: input.createdBy,
      })
      .onConflictDoUpdate({
        target: [budgetLimits.organizationId, budgetLimits.scopeKey],
        set: {
          agentId: input.agentId ?? null,
          monthlyLimitUsd: roundUsd4(input.monthlyLimitUsd).toFixed(4),
          alertThresholdPct: input.alertThresholdPct,
          hardLimitPct: input.hardLimitPct,
          carryOver: input.carryOver,
          carriedOverBalanceUsd: roundUsd4(input.carriedOverBalanceUsd).toFixed(4),
          resetDayOfMonth: input.resetDayOfMonth,
          webhookUrl: input.webhookUrl ?? null,
          updatedAt: new Date(),
        },
      })
      .returning();

    const saved = rows[0];
    if (saved === undefined) {
      throw new Error(`Failed to persist budget limit for scope "${scopeKey}"`);
    }
    return mapBudgetLimitRow(saved);
  }

  async markBudgetAlertSentScoped(
    organizationId: string,
    budgetId: string,
    periodMonth: string
  ): Promise<void> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    await db
      .update(budgetLimits)
      .set({ lastAlertSentPeriod: periodMonth, updatedAt: new Date() })
      .where(
        this.scopeWhere(budgetLimits.organizationId, scopedOrgId, eq(budgetLimits.id, budgetId))
      );
  }
}
