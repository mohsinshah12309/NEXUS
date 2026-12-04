/**
 * @nexus/api - PostgreSQL Executions Store (Drizzle ORM)
 * Phase 32: Immutable Execution Steps, Query Filters, Retention Pruning & Soft Deletes
 */

import { Injectable } from '@nestjs/common';
import { type SQL, asc, desc, eq, gte, isNull, lt, lte, sql } from 'drizzle-orm';

import {
  type ExecutionRow,
  type ExecutionStepRow,
  executionSteps,
  executions,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type AppendImmutableStepInput,
  type CreateExecutionRecordInput,
  type ExecutionHistoryRecord,
  type ExecutionStepHistoryRecord,
  ExecutionsStore,
  type ListExecutionsFilter,
  type UpdateExecutionStatusInput,
} from './executions.store';

const EXECUTION_SELECT_COLUMNS = {
  id: executions.id,
  organizationId: executions.organizationId,
  workflowVersionId: executions.workflowVersionId,
  agentId: executions.agentId,
  status: executions.status,
  input: executions.input,
  startedAt: executions.startedAt,
  completedAt: executions.completedAt,
  totalCost: executions.totalCost,
  totalTokens: executions.totalTokens,
  deletedAt: executions.deletedAt,
} as const;

const EXECUTION_STEP_SELECT_COLUMNS = {
  id: executionSteps.id,
  executionId: executionSteps.executionId,
  organizationId: executionSteps.organizationId,
  stepName: executionSteps.stepName,
  agentId: executionSteps.agentId,
  toolId: executionSteps.toolId,
  input: executionSteps.input,
  output: executionSteps.output,
  status: executionSteps.status,
  durationMs: executionSteps.durationMs,
  retryCount: executionSteps.retryCount,
  error: executionSteps.error,
  createdAt: executionSteps.createdAt,
} as const;

function mapExecutionRow(row: ExecutionRow): ExecutionHistoryRecord {
  const parsedCost = Number(row.totalCost);
  return {
    id: row.id,
    organizationId: row.organizationId,
    workflowVersionId: row.workflowVersionId,
    agentId: row.agentId,
    status: row.status,
    input: row.input,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    totalCost: Number.isFinite(parsedCost) ? parsedCost : 0,
    totalTokens: row.totalTokens,
    deletedAt: row.deletedAt,
  };
}

function mapStepRow(row: ExecutionStepRow): ExecutionStepHistoryRecord {
  return {
    id: row.id,
    executionId: row.executionId,
    organizationId: row.organizationId,
    stepName: row.stepName,
    agentId: row.agentId,
    toolId: row.toolId,
    input: row.input,
    output: row.output,
    status: row.status,
    durationMs: row.durationMs,
    retryCount: row.retryCount,
    error: row.error,
    createdAt: row.createdAt,
  };
}

@Injectable()
export class PostgresExecutionsStore extends TenantScopedPgRepository implements ExecutionsStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createExecutionScoped(input: CreateExecutionRecordInput): Promise<ExecutionHistoryRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const inserted = await db
      .insert(executions)
      .values({
        ...(input.id !== undefined ? { id: input.id } : {}),
        organizationId: scopedOrgId,
        workflowVersionId: input.workflowVersionId,
        agentId: input.agentId ?? null,
        status: input.status ?? 'pending',
        input: input.input !== undefined ? { ...input.input } : {},
      })
      .returning(EXECUTION_SELECT_COLUMNS);

    const created = inserted[0];
    if (created === undefined) {
      throw new Error('Failed to persist execution record');
    }
    return mapExecutionRow(created);
  }

  async findExecutionByIdScoped(
    organizationId: string,
    executionId: string,
    includeDeleted = false
  ): Promise<ExecutionHistoryRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const clauses: SQL[] = [eq(executions.id, executionId)];
    if (!includeDeleted) {
      clauses.push(isNull(executions.deletedAt));
    }

    const rows = await db
      .select(EXECUTION_SELECT_COLUMNS)
      .from(executions)
      .where(this.scopeWhere(executions.organizationId, scopedOrgId, ...clauses))
      .limit(1);

    const row = rows[0];
    return row !== undefined ? mapExecutionRow(row) : undefined;
  }

  async listExecutionsScoped(
    filter: ListExecutionsFilter
  ): Promise<readonly ExecutionHistoryRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(filter.organizationId);
    const clauses: SQL[] = [];

    if (filter.includeDeleted !== true) {
      clauses.push(isNull(executions.deletedAt));
    }
    if (filter.agentId !== undefined) {
      clauses.push(eq(executions.agentId, filter.agentId));
    }
    if (filter.workflowVersionId !== undefined) {
      clauses.push(eq(executions.workflowVersionId, filter.workflowVersionId));
    }
    if (filter.status !== undefined) {
      clauses.push(eq(executions.status, filter.status));
    }
    if (filter.from !== undefined) {
      clauses.push(gte(executions.startedAt, filter.from));
    }
    if (filter.to !== undefined) {
      clauses.push(lte(executions.startedAt, filter.to));
    }

    const safeLimit = Math.min(200, Math.max(1, filter.limit ?? 50));
    const rows = await db
      .select(EXECUTION_SELECT_COLUMNS)
      .from(executions)
      .where(this.scopeWhere(executions.organizationId, scopedOrgId, ...clauses))
      .orderBy(desc(executions.startedAt))
      .limit(safeLimit);

    return rows.map(mapExecutionRow);
  }

  async updateExecutionStatusScoped(
    input: UpdateExecutionStatusInput
  ): Promise<ExecutionHistoryRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const isTerminal =
      input.status === 'completed' || input.status === 'failed' || input.status === 'cancelled';

    const rows = await db
      .update(executions)
      .set({
        status: input.status,
        ...(input.input !== undefined ? { input: { ...input.input } } : {}),
        ...(input.totalCost !== undefined ? { totalCost: input.totalCost.toFixed(6) } : {}),
        ...(input.totalTokens !== undefined ? { totalTokens: input.totalTokens } : {}),
        ...(input.completedAt !== undefined
          ? { completedAt: input.completedAt }
          : isTerminal
            ? { completedAt: new Date() }
            : {}),
      })
      .where(
        this.scopeWhere(
          executions.organizationId,
          scopedOrgId,
          eq(executions.id, input.executionId),
          isNull(executions.deletedAt)
        )
      )
      .returning(EXECUTION_SELECT_COLUMNS);

    const updated = rows[0];
    return updated !== undefined ? mapExecutionRow(updated) : undefined;
  }

  async appendImmutableStepScoped(
    input: AppendImmutableStepInput
  ): Promise<ExecutionStepHistoryRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    return db.transaction(async (tx) => {
      const parentRows = await tx
        .select(EXECUTION_SELECT_COLUMNS)
        .from(executions)
        .where(
          this.scopeWhere(
            executions.organizationId,
            scopedOrgId,
            eq(executions.id, input.executionId),
            isNull(executions.deletedAt)
          )
        )
        .limit(1);

      const parent = parentRows[0];
      if (parent === undefined) {
        return undefined;
      }

      const inserted = await tx
        .insert(executionSteps)
        .values({
          executionId: input.executionId,
          organizationId: scopedOrgId,
          stepName: input.stepName,
          agentId: input.agentId,
          toolId: input.toolId ?? null,
          input: input.input ?? {},
          output: input.output ?? {},
          status: input.status,
          durationMs: Math.max(0, Math.floor(input.durationMs)),
          retryCount: Math.max(0, Math.floor(input.retryCount)),
          error: input.error ?? null,
        })
        .returning(EXECUTION_STEP_SELECT_COLUMNS);

      const created = inserted[0];
      if (created === undefined) {
        throw new Error('Failed to append immutable execution step');
      }

      const addCost = input.costUsd ?? 0;
      const addTokens = input.tokens ?? 0;
      if (addCost > 0 || addTokens > 0) {
        const nextCost = (Number(parent.totalCost) + addCost).toFixed(6);
        await tx
          .update(executions)
          .set({
            totalCost: nextCost,
            totalTokens: sql`${executions.totalTokens} + ${addTokens}`,
          })
          .where(
            this.scopeWhere(
              executions.organizationId,
              scopedOrgId,
              eq(executions.id, input.executionId)
            )
          );
      }

      return mapStepRow(created);
    });
  }

  async listStepsByExecutionScoped(
    organizationId: string,
    executionId: string
  ): Promise<readonly ExecutionStepHistoryRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select(EXECUTION_STEP_SELECT_COLUMNS)
      .from(executionSteps)
      .where(
        this.scopeWhere(
          executionSteps.organizationId,
          scopedOrgId,
          eq(executionSteps.executionId, executionId)
        )
      )
      .orderBy(asc(executionSteps.createdAt), asc(executionSteps.id));

    return rows.map(mapStepRow);
  }

  async softDeleteExecutionScoped(
    organizationId: string,
    executionId: string,
    deletedAt: Date = new Date()
  ): Promise<ExecutionHistoryRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .update(executions)
      .set({ deletedAt })
      .where(
        this.scopeWhere(
          executions.organizationId,
          scopedOrgId,
          eq(executions.id, executionId),
          isNull(executions.deletedAt)
        )
      )
      .returning(EXECUTION_SELECT_COLUMNS);

    const updated = rows[0];
    return updated !== undefined ? mapExecutionRow(updated) : undefined;
  }

  async pruneExpiredExecutionsScoped(
    organizationId: string,
    cutoffDate: Date,
    dryRun: boolean
  ): Promise<number> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    if (dryRun) {
      const candidates = await db
        .select({ id: executions.id })
        .from(executions)
        .where(
          this.scopeWhere(
            executions.organizationId,
            scopedOrgId,
            lt(executions.startedAt, cutoffDate),
            isNull(executions.deletedAt)
          )
        );
      return candidates.length;
    }

    const pruned = await db
      .update(executions)
      .set({ deletedAt: new Date() })
      .where(
        this.scopeWhere(
          executions.organizationId,
          scopedOrgId,
          lt(executions.startedAt, cutoffDate),
          isNull(executions.deletedAt)
        )
      )
      .returning({ id: executions.id });

    return pruned.length;
  }
}
