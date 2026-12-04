/**
 * @nexus/api - PostgreSQL Workflows Store (Drizzle ORM)
 * Phase 16: Transactional workflow definition creation with initial v1 snapshot
 */

import { ConflictException, Injectable } from '@nestjs/common';
import { type SQL, desc, eq, ilike, isNull, or } from 'drizzle-orm';

import { type WorkflowRow, workflowVersions, workflows } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type CreateWorkflowRecordInput,
  type ListWorkflowsFilter,
  type WorkflowRecord,
  WorkflowsStore,
} from './workflows.store';

const WORKFLOW_SELECT_COLUMNS = {
  id: workflows.id,
  organizationId: workflows.organizationId,
  name: workflows.name,
  description: workflows.description,
  status: workflows.status,
  version: workflows.version,
  activeVersionId: workflows.activeVersionId,
  steps: workflows.steps,
  triggers: workflows.triggers,
  createdBy: workflows.createdBy,
  createdAt: workflows.createdAt,
  updatedAt: workflows.updatedAt,
  deletedAt: workflows.deletedAt,
} as const;

function mapWorkflowRow(row: WorkflowRow): WorkflowRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    description: row.description,
    status: row.status,
    version: row.version,
    activeVersionId: row.activeVersionId,
    steps: row.steps,
    triggers: row.triggers,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const pgCode = (error as { code?: unknown }).code;
  if (pgCode === '23505') {
    return true;
  }
  const cause = (error as { cause?: { code?: unknown } }).cause;
  return cause?.code === '23505';
}

@Injectable()
export class PostgresWorkflowsStore extends TenantScopedPgRepository implements WorkflowsStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createWorkflowScoped(input: CreateWorkflowRecordInput): Promise<WorkflowRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    try {
      return await db.transaction(async (tx) => {
        const insertedWorkflows = await tx
          .insert(workflows)
          .values({
            organizationId: scopedOrgId,
            name: input.name,
            description: input.description,
            status: 'draft',
            version: 1,
            steps: [...input.steps],
            triggers: [...input.triggers],
            createdBy: input.createdBy,
          })
          .returning(WORKFLOW_SELECT_COLUMNS);

        const created = insertedWorkflows[0];
        if (created === undefined) {
          throw new Error('Failed to insert workflow record');
        }

        const insertedVersions = await tx
          .insert(workflowVersions)
          .values({
            organizationId: scopedOrgId,
            workflowId: created.id,
            versionNumber: 1,
            definition: {
              name: input.name,
              description: input.description,
              steps: [...input.steps],
              triggers: [...input.triggers],
            },
            createdBy: input.createdBy,
          })
          .returning({ id: workflowVersions.id });

        const v1 = insertedVersions[0];
        if (v1 === undefined) {
          throw new Error('Failed to create initial workflow version');
        }

        const updatedRows = await tx
          .update(workflows)
          .set({ activeVersionId: v1.id })
          .where(eq(workflows.id, created.id))
          .returning(WORKFLOW_SELECT_COLUMNS);

        return mapWorkflowRow(updatedRows[0] ?? { ...created, activeVersionId: v1.id });
      });
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Workflow "${input.name}" already exists in this organization`);
      }
      throw error;
    }
  }

  async listWorkflowsScoped(
    organizationId: string,
    filter?: ListWorkflowsFilter
  ): Promise<readonly WorkflowRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const conditions: SQL[] = [isNull(workflows.deletedAt)];

    if (filter?.status !== undefined) {
      conditions.push(eq(workflows.status, filter.status));
    }

    const search = filter?.search?.trim();
    if (search !== undefined && search.length > 0) {
      const pattern = `%${search}%`;
      const searchCond = or(ilike(workflows.name, pattern), ilike(workflows.description, pattern));
      if (searchCond !== undefined) {
        conditions.push(searchCond);
      }
    }

    const rows = await db
      .select(WORKFLOW_SELECT_COLUMNS)
      .from(workflows)
      .where(this.scopeWhere(workflows.organizationId, scopedOrgId, ...conditions))
      .orderBy(desc(workflows.createdAt));

    return rows.map(mapWorkflowRow);
  }

  async findWorkflowByIdScoped(
    organizationId: string,
    workflowId: string
  ): Promise<WorkflowRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(WORKFLOW_SELECT_COLUMNS)
      .from(workflows)
      .where(
        this.scopeWhere(
          workflows.organizationId,
          scopedOrgId,
          eq(workflows.id, workflowId),
          isNull(workflows.deletedAt)
        )
      );

    const row = rows[0];
    return row !== undefined ? mapWorkflowRow(row) : undefined;
  }
}
