/**
 * @nexus/api - PostgreSQL Dead Letter Queue Store (Drizzle ORM)
 * Phase 35: Tenant-Scoped Persistent DLQ Storage
 */

import { Injectable } from '@nestjs/common';
import { type SQL, desc, eq } from 'drizzle-orm';

import { type DeadLetterQueueRow, deadLetterQueue } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type DlqRecord,
  DlqStore,
  type EnqueueDlqInput,
  type ListDlqFilter,
  type UpdateDlqResolutionInput,
} from './dlq.store';

const DLQ_SELECT_COLUMNS = {
  id: deadLetterQueue.id,
  organizationId: deadLetterQueue.organizationId,
  executionId: deadLetterQueue.executionId,
  agentId: deadLetterQueue.agentId,
  toolId: deadLetterQueue.toolId,
  errorType: deadLetterQueue.errorType,
  failureReason: deadLetterQueue.failureReason,
  failedAt: deadLetterQueue.failedAt,
  retryCount: deadLetterQueue.retryCount,
  maxRetries: deadLetterQueue.maxRetries,
  resolutionStatus: deadLetterQueue.resolutionStatus,
  escalatedTo: deadLetterQueue.escalatedTo,
  resolvedBy: deadLetterQueue.resolvedBy,
  resolvedAt: deadLetterQueue.resolvedAt,
  resolutionNotes: deadLetterQueue.resolutionNotes,
  metadata: deadLetterQueue.metadata,
  createdAt: deadLetterQueue.createdAt,
  updatedAt: deadLetterQueue.updatedAt,
} as const;

function mapDlqRow(row: DeadLetterQueueRow): DlqRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    executionId: row.executionId,
    agentId: row.agentId,
    toolId: row.toolId,
    errorType: row.errorType,
    failureReason: row.failureReason,
    failedAt: row.failedAt,
    retryCount: row.retryCount,
    maxRetries: row.maxRetries,
    resolutionStatus: row.resolutionStatus,
    escalatedTo: row.escalatedTo,
    resolvedBy: row.resolvedBy,
    resolvedAt: row.resolvedAt,
    resolutionNotes: row.resolutionNotes,
    metadata: row.metadata,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class PostgresDlqStore extends TenantScopedPgRepository implements DlqStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async enqueueScoped(input: EnqueueDlqInput): Promise<DlqRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const now = new Date();

    const rows = await db
      .insert(deadLetterQueue)
      .values({
        organizationId: scopedOrgId,
        executionId: input.executionId,
        agentId: input.agentId ?? null,
        toolId: input.toolId ?? null,
        errorType: input.errorType,
        failureReason: input.failureReason,
        failedAt: now,
        retryCount: input.retryCount,
        maxRetries: input.maxRetries,
        resolutionStatus: 'pending',
        metadata: input.metadata !== undefined ? { ...input.metadata } : {},
      })
      .onConflictDoUpdate({
        target: [deadLetterQueue.organizationId, deadLetterQueue.executionId],
        set: {
          agentId: input.agentId ?? null,
          toolId: input.toolId ?? null,
          errorType: input.errorType,
          failureReason: input.failureReason,
          failedAt: now,
          retryCount: input.retryCount,
          maxRetries: input.maxRetries,
          resolutionStatus: 'pending',
          metadata: input.metadata !== undefined ? { ...input.metadata } : {},
          updatedAt: now,
        },
      })
      .returning(DLQ_SELECT_COLUMNS);

    const row = rows[0];
    if (row === undefined) {
      throw new Error('Failed to insert DeadLetterQueue entry');
    }
    return mapDlqRow(row);
  }

  async findByIdScoped(organizationId: string, id: string): Promise<DlqRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(DLQ_SELECT_COLUMNS)
      .from(deadLetterQueue)
      .where(
        this.scopeWhere(deadLetterQueue.organizationId, scopedOrgId, eq(deadLetterQueue.id, id))
      )
      .limit(1);

    const row = rows[0];
    return row !== undefined ? mapDlqRow(row) : undefined;
  }

  async listScoped(filter: ListDlqFilter): Promise<readonly DlqRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(filter.organizationId);
    const clauses: SQL[] = [];

    if (filter.resolutionStatus !== undefined) {
      clauses.push(eq(deadLetterQueue.resolutionStatus, filter.resolutionStatus));
    }
    if (filter.agentId !== undefined) {
      clauses.push(eq(deadLetterQueue.agentId, filter.agentId));
    }
    if (filter.toolId !== undefined) {
      clauses.push(eq(deadLetterQueue.toolId, filter.toolId));
    }
    if (filter.errorType !== undefined) {
      clauses.push(eq(deadLetterQueue.errorType, filter.errorType));
    }

    const safeLimit = Math.min(200, Math.max(1, filter.limit ?? 50));
    const rows = await db
      .select(DLQ_SELECT_COLUMNS)
      .from(deadLetterQueue)
      .where(this.scopeWhere(deadLetterQueue.organizationId, scopedOrgId, ...clauses))
      .orderBy(desc(deadLetterQueue.failedAt))
      .limit(safeLimit);

    return rows.map(mapDlqRow);
  }

  async updateResolutionScoped(input: UpdateDlqResolutionInput): Promise<DlqRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const rows = await db
      .update(deadLetterQueue)
      .set({
        resolutionStatus: input.resolutionStatus,
        ...(input.retryCount !== undefined ? { retryCount: input.retryCount } : {}),
        ...(input.escalatedTo !== undefined ? { escalatedTo: input.escalatedTo } : {}),
        ...(input.resolvedBy !== undefined ? { resolvedBy: input.resolvedBy } : {}),
        ...(input.resolvedAt !== undefined ? { resolvedAt: input.resolvedAt } : {}),
        ...(input.resolutionNotes !== undefined ? { resolutionNotes: input.resolutionNotes } : {}),
        updatedAt: new Date(),
      })
      .where(
        this.scopeWhere(
          deadLetterQueue.organizationId,
          scopedOrgId,
          eq(deadLetterQueue.id, input.id)
        )
      )
      .returning(DLQ_SELECT_COLUMNS);

    const row = rows[0];
    return row !== undefined ? mapDlqRow(row) : undefined;
  }
}
