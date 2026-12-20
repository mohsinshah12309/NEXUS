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
  type ProviderUsageSummary,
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

  async getProviderUsageScoped(
    organizationId: string,
    executionId: string
  ): Promise<ProviderUsageSummary> {
    const org = this.requireOrganizationId(organizationId);
    const pool = this.databaseService.getClient().pool;
    const table = await pool.query<{ present: boolean }>(
      "SELECT to_regclass('worker_llm_usage') IS NOT NULL AS present"
    );
    if (table.rows[0]?.present !== true)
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
    const result = await pool.query<{
      recorded: string;
      estimated: string;
      input_tokens: string;
      output_tokens: string;
      known_cost: string;
      pending: string;
      unpriced: string;
    }>(
      `
      SELECT COALESCE(SUM((record->'usage'->>'inputTokens')::bigint),0)::text AS input_tokens,
      COALESCE(SUM((record->'usage'->>'outputTokens')::bigint),0)::text AS output_tokens,
      COALESCE(SUM((record->>'costUsd')::numeric),0)::text AS known_cost,
      COUNT(record)::text AS recorded,
      COUNT(*) FILTER (WHERE record IS NULL)::text AS pending,
      COUNT(*) FILTER (WHERE record IS NOT NULL AND record->>'costUsd' IS NULL)::text AS unpriced,
      COUNT(*) FILTER (WHERE record IS NOT NULL AND record->>'usageSource' IS DISTINCT FROM 'provider')::text AS estimated
      FROM worker_llm_usage WHERE organization_id=$1 AND execution_id=$2`,
      [org, executionId]
    );
    const row = result.rows[0];
    const pendingCalls = Number(row?.pending ?? 0),
      unpricedCalls = Number(row?.unpriced ?? 0);
    return {
      available: true,
      recordedCalls: Number(row?.recorded ?? 0),
      estimatedCalls: Number(row?.estimated ?? 0),
      inputTokens: Number(row?.input_tokens ?? 0),
      outputTokens: Number(row?.output_tokens ?? 0),
      knownCostUsd: Number(row?.known_cost ?? 0),
      pendingCalls,
      unpricedCalls,
      complete: pendingCalls === 0 && unpricedCalls === 0 && Number(row?.estimated ?? 0) === 0,
    };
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
    const scopeKey = input.agentId ?? 'org';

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
