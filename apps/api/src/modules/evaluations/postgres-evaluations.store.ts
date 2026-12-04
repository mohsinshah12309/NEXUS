/**
 * @nexus/api - PostgreSQL Evaluations Store (Drizzle ORM)
 * Phase 41 & 42: Persists Evaluation Cases & Runs scoped by organizationId
 */

import { Injectable } from '@nestjs/common';
import { type SQL, asc, desc, eq, gte } from 'drizzle-orm';

import {
  type EvaluationCaseRow,
  type EvaluationRunRow,
  type OnlineDriftConfigRow,
  type OnlineEvaluationRow,
  evaluationCases,
  evaluationRuns,
  onlineDriftConfigs,
  onlineEvaluations,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  EvaluationsStore,
  type InsertEvaluationRunInput,
  type PersistedDriftConfig,
  type PersistedEvaluationCase,
  type PersistedEvaluationRun,
  type PersistedOnlineEvaluation,
  type UpsertEvaluationCaseInput,
} from './evaluations.store';

function mapCaseRow(row: EvaluationCaseRow): PersistedEvaluationCase {
  return {
    id: row.id,
    organizationId: row.organizationId,
    caseKey: row.caseKey,
    workflowId: row.workflowId,
    datasetVersion: row.datasetVersion,
    category: row.category,
    input: row.input,
    expectedOutput: row.expectedOutput,
    expectedTools: row.expectedTools,
    riskLevel: row.riskLevel,
    tags: row.tags,
    policyExpectation: row.policyExpectation,
    createdAt: row.createdAt,
  };
}

function mapRunRow(row: EvaluationRunRow): PersistedEvaluationRun {
  return {
    id: row.id,
    organizationId: row.organizationId,
    agentVersionId: row.agentVersionId,
    evaluatorMode: row.evaluatorMode,
    status: row.status,
    caseIds: row.caseIds,
    results: row.results,
    passRate: Number(row.passRate),
    previousRunId: row.previousRunId,
    regressionDelta: row.regressionDelta !== null ? Number(row.regressionDelta) : null,
    totalDurationMs: row.totalDurationMs,
    totalCostUsd: Number(row.totalCostUsd),
    startedAt: row.startedAt,
    completedAt: row.completedAt,
  };
}

function mapDriftConfigRow(row: OnlineDriftConfigRow): PersistedDriftConfig {
  return {
    id: row.id,
    organizationId: row.organizationId,
    agentId: row.agentId,
    sampleRate: Number(row.sampleRate),
    dropThresholdPct: Number(row.dropThresholdPct),
    autoPauseOnDrift: row.autoPauseOnDrift,
    paused: row.paused,
    alertEmail: row.alertEmail,
    updatedAt: row.updatedAt,
  };
}

function mapOnlineEvalRow(row: OnlineEvaluationRow): PersistedOnlineEvaluation {
  return {
    id: row.id,
    organizationId: row.organizationId,
    executionId: row.executionId,
    agentId: row.agentId,
    taskCompleted: row.taskCompleted,
    toolAccuracy: Number(row.toolAccuracy),
    policyCompliant: row.policyCompliant,
    latencyMs: row.latencyMs,
    costUsd: Number(row.costUsd),
    evaluatedAt: row.evaluatedAt,
  };
}

@Injectable()
export class PostgresEvaluationsStore extends TenantScopedPgRepository implements EvaluationsStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async upsertEvaluationCaseScoped(
    input: UpsertEvaluationCaseInput
  ): Promise<PersistedEvaluationCase> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const rows = await db
      .insert(evaluationCases)
      .values({
        organizationId: scopedOrgId,
        caseKey: input.caseKey,
        workflowId: input.workflowId,
        datasetVersion: input.datasetVersion,
        category: input.category,
        input: { ...input.input },
        expectedOutput: input.expectedOutput,
        expectedTools: [...input.expectedTools],
        riskLevel: input.riskLevel,
        tags: [...input.tags],
        policyExpectation: { ...input.policyExpectation },
        createdBy: input.createdBy,
      })
      .onConflictDoUpdate({
        target: [
          evaluationCases.organizationId,
          evaluationCases.caseKey,
          evaluationCases.datasetVersion,
        ],
        set: {
          workflowId: input.workflowId,
          category: input.category,
          input: { ...input.input },
          expectedOutput: input.expectedOutput,
          expectedTools: [...input.expectedTools],
          riskLevel: input.riskLevel,
          tags: [...input.tags],
          policyExpectation: { ...input.policyExpectation },
          updatedAt: new Date(),
        },
      })
      .returning();

    const saved = rows[0];
    if (saved === undefined) {
      throw new Error(`Failed to persist evaluation case "${input.caseKey}"`);
    }
    return mapCaseRow(saved);
  }

  async listEvaluationCasesScoped(filter: {
    readonly organizationId: string;
    readonly datasetVersion?: string | undefined;
    readonly category?: string | undefined;
  }): Promise<readonly PersistedEvaluationCase[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(filter.organizationId);
    const conditions: SQL<unknown>[] = [];

    if (filter.datasetVersion !== undefined) {
      conditions.push(eq(evaluationCases.datasetVersion, filter.datasetVersion));
    }
    if (filter.category !== undefined) {
      conditions.push(eq(evaluationCases.category, filter.category));
    }

    const rows = await db
      .select()
      .from(evaluationCases)
      .where(this.scopeWhere(evaluationCases.organizationId, scopedOrgId, ...conditions))
      .orderBy(asc(evaluationCases.caseKey));

    return rows.map(mapCaseRow);
  }

  async insertEvaluationRunScoped(
    input: InsertEvaluationRunInput
  ): Promise<PersistedEvaluationRun> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const rows = await db
      .insert(evaluationRuns)
      .values({
        id: input.id,
        organizationId: scopedOrgId,
        agentVersionId: input.agentVersionId,
        evaluatorMode: input.evaluatorMode,
        status: input.status,
        caseIds: [...input.caseIds],
        results: [...input.results],
        passRate: input.passRate.toFixed(4),
        previousRunId: input.previousRunId ?? null,
        regressionDelta:
          input.regressionDelta !== undefined && input.regressionDelta !== null
            ? input.regressionDelta.toFixed(4)
            : null,
        totalDurationMs: input.totalDurationMs,
        totalCostUsd: input.totalCostUsd.toFixed(4),
        startedAt: input.startedAt,
        completedAt: input.completedAt,
        createdBy: input.createdBy,
      })
      .returning();

    const saved = rows[0];
    if (saved === undefined) {
      throw new Error(`Failed to insert evaluation run "${input.id}"`);
    }
    return mapRunRow(saved);
  }

  async findEvaluationRunByIdScoped(
    organizationId: string,
    runId: string
  ): Promise<PersistedEvaluationRun | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select()
      .from(evaluationRuns)
      .where(
        this.scopeWhere(evaluationRuns.organizationId, scopedOrgId, eq(evaluationRuns.id, runId))
      )
      .limit(1);

    const row = rows[0];
    return row !== undefined ? mapRunRow(row) : undefined;
  }

  async listEvaluationRunsScoped(
    organizationId: string,
    agentVersionId?: string
  ): Promise<readonly PersistedEvaluationRun[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const conditions: SQL<unknown>[] = [];
    if (agentVersionId !== undefined) {
      conditions.push(eq(evaluationRuns.agentVersionId, agentVersionId));
    }
    const rows = await db
      .select()
      .from(evaluationRuns)
      .where(this.scopeWhere(evaluationRuns.organizationId, scopedOrgId, ...conditions))
      .orderBy(desc(evaluationRuns.startedAt));

    return rows.map(mapRunRow);
  }

  async upsertDriftConfigScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly sampleRate: number;
    readonly dropThresholdPct: number;
    readonly autoPauseOnDrift: boolean;
    readonly alertEmail?: string | null | undefined;
  }): Promise<PersistedDriftConfig> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const rows = await db
      .insert(onlineDriftConfigs)
      .values({
        organizationId: scopedOrgId,
        agentId: input.agentId,
        sampleRate: input.sampleRate.toFixed(3),
        dropThresholdPct: input.dropThresholdPct.toFixed(3),
        autoPauseOnDrift: input.autoPauseOnDrift,
        paused: false,
        alertEmail: input.alertEmail ?? null,
      })
      .onConflictDoUpdate({
        target: [onlineDriftConfigs.organizationId, onlineDriftConfigs.agentId],
        set: {
          sampleRate: input.sampleRate.toFixed(3),
          dropThresholdPct: input.dropThresholdPct.toFixed(3),
          autoPauseOnDrift: input.autoPauseOnDrift,
          alertEmail: input.alertEmail ?? null,
          updatedAt: new Date(),
        },
      })
      .returning();

    const saved = rows[0];
    if (saved === undefined) {
      throw new Error(`Failed to persist drift config for agent "${input.agentId}"`);
    }
    return mapDriftConfigRow(saved);
  }

  async getDriftConfigScoped(
    organizationId: string,
    agentId: string
  ): Promise<PersistedDriftConfig | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select()
      .from(onlineDriftConfigs)
      .where(
        this.scopeWhere(
          onlineDriftConfigs.organizationId,
          scopedOrgId,
          eq(onlineDriftConfigs.agentId, agentId)
        )
      )
      .limit(1);
    const row = rows[0];
    return row !== undefined ? mapDriftConfigRow(row) : undefined;
  }

  async setAgentDriftPausedScoped(
    organizationId: string,
    agentId: string,
    paused: boolean
  ): Promise<void> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    await db
      .update(onlineDriftConfigs)
      .set({ paused, updatedAt: new Date() })
      .where(
        this.scopeWhere(
          onlineDriftConfigs.organizationId,
          scopedOrgId,
          eq(onlineDriftConfigs.agentId, agentId)
        )
      );
  }

  async insertOnlineEvaluationScoped(input: {
    readonly organizationId: string;
    readonly executionId: string;
    readonly agentId: string;
    readonly taskCompleted: boolean;
    readonly toolAccuracy: number;
    readonly policyCompliant: boolean;
    readonly latencyMs: number;
    readonly costUsd: number;
    readonly evaluatedAt: Date;
  }): Promise<PersistedOnlineEvaluation> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const rows = await db
      .insert(onlineEvaluations)
      .values({
        organizationId: scopedOrgId,
        executionId: input.executionId,
        agentId: input.agentId,
        taskCompleted: input.taskCompleted,
        toolAccuracy: input.toolAccuracy.toFixed(4),
        policyCompliant: input.policyCompliant,
        latencyMs: input.latencyMs,
        costUsd: input.costUsd.toFixed(4),
        evaluatedAt: input.evaluatedAt,
      })
      .returning();

    const saved = rows[0];
    if (saved === undefined) {
      throw new Error(`Failed to persist online evaluation for execution "${input.executionId}"`);
    }
    return mapOnlineEvalRow(saved);
  }

  async listOnlineEvaluationsScoped(
    organizationId: string,
    agentId: string,
    since?: Date
  ): Promise<readonly PersistedOnlineEvaluation[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const conditions: SQL<unknown>[] = [eq(onlineEvaluations.agentId, agentId)];
    if (since !== undefined) {
      conditions.push(gte(onlineEvaluations.evaluatedAt, since));
    }
    const rows = await db
      .select()
      .from(onlineEvaluations)
      .where(this.scopeWhere(onlineEvaluations.organizationId, scopedOrgId, ...conditions))
      .orderBy(asc(onlineEvaluations.evaluatedAt));
    return rows.map(mapOnlineEvalRow);
  }
}
