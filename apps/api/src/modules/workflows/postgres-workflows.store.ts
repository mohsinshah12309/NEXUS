/**
 * @nexus/api - PostgreSQL Workflows Store (Drizzle ORM)
 * Phase 16 & Phase 17: Transactional workflow definitions and immutable version snapshots
 */

import { ConflictException, Injectable } from '@nestjs/common';
import { type SQL, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';

import {
  type WorkflowRow,
  type WorkflowVersionRow,
  workflowVersions,
  workflows,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type CreateWorkflowRecordInput,
  type CreateWorkflowVersionInput,
  type ListWorkflowsFilter,
  type WorkflowRecord,
  type WorkflowVersionRecord,
  WorkflowsStore,
} from './workflows.store';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

const WORKFLOW_VERSION_SELECT_COLUMNS = {
  id: workflowVersions.id,
  organizationId: workflowVersions.organizationId,
  workflowId: workflowVersions.workflowId,
  versionNumber: workflowVersions.versionNumber,
  definition: workflowVersions.definition,
  createdBy: workflowVersions.createdBy,
  createdAt: workflowVersions.createdAt,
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

function mapWorkflowVersionRow(row: WorkflowVersionRow): WorkflowVersionRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    workflowId: row.workflowId,
    versionNumber: row.versionNumber,
    name: row.definition.name,
    description: row.definition.description,
    steps: row.definition.steps,
    triggers: row.definition.triggers,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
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

  async createWorkflowVersionScoped(
    input: CreateWorkflowVersionInput
  ): Promise<WorkflowRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    try {
      return await db.transaction(async (tx) => {
        const existingRows = await tx
          .select(WORKFLOW_SELECT_COLUMNS)
          .from(workflows)
          .where(
            this.scopeWhere(
              workflows.organizationId,
              scopedOrgId,
              eq(workflows.id, input.workflowId),
              isNull(workflows.deletedAt)
            )
          );
        const existing = existingRows[0];
        if (existing === undefined) {
          return undefined;
        }

        const maxRows = await tx
          .select({ maxVer: sql<number>`coalesce(max(${workflowVersions.versionNumber}), 0)::int` })
          .from(workflowVersions)
          .where(
            this.scopeWhere(
              workflowVersions.organizationId,
              scopedOrgId,
              eq(workflowVersions.workflowId, input.workflowId)
            )
          );

        const nextVersionNumber = (maxRows[0]?.maxVer ?? existing.version) + 1;

        const insertedVersions = await tx
          .insert(workflowVersions)
          .values({
            organizationId: scopedOrgId,
            workflowId: input.workflowId,
            versionNumber: nextVersionNumber,
            definition: {
              name: input.name,
              description: input.description,
              steps: [...input.steps],
              triggers: [...input.triggers],
            },
            createdBy: input.createdBy,
          })
          .returning({ id: workflowVersions.id });

        const inserted = insertedVersions[0];
        if (inserted === undefined) {
          throw new Error('Failed to create immutable workflow version snapshot');
        }

        const updatedRows = await tx
          .update(workflows)
          .set({
            name: input.name,
            description: input.description,
            ...(input.nextStatus !== undefined ? { status: input.nextStatus } : {}),
            version: nextVersionNumber,
            activeVersionId: inserted.id,
            steps: [...input.steps],
            triggers: [...input.triggers],
            updatedAt: new Date(),
          })
          .where(
            this.scopeWhere(
              workflows.organizationId,
              scopedOrgId,
              eq(workflows.id, input.workflowId)
            )
          )
          .returning(WORKFLOW_SELECT_COLUMNS);

        const updated = updatedRows[0];
        return updated !== undefined ? mapWorkflowRow(updated) : undefined;
      });
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Workflow "${input.name}" already exists in this organization`);
      }
      throw error;
    }
  }

  async listWorkflowVersionsScoped(
    organizationId: string,
    workflowId: string
  ): Promise<readonly WorkflowVersionRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select(WORKFLOW_VERSION_SELECT_COLUMNS)
      .from(workflowVersions)
      .where(
        this.scopeWhere(
          workflowVersions.organizationId,
          scopedOrgId,
          eq(workflowVersions.workflowId, workflowId)
        )
      )
      .orderBy(desc(workflowVersions.versionNumber));

    return rows.map(mapWorkflowVersionRow);
  }

  async findWorkflowVersionByIdOrNumberScoped(
    organizationId: string,
    workflowId: string,
    idOrNumber: string
  ): Promise<WorkflowVersionRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const trimmed = idOrNumber.trim();

    let predicate: SQL;
    if (UUID_REGEX.test(trimmed)) {
      predicate = eq(workflowVersions.id, trimmed);
    } else if (/^\d+$/.test(trimmed)) {
      predicate = eq(workflowVersions.versionNumber, Number.parseInt(trimmed, 10));
    } else {
      return undefined;
    }

    const rows = await db
      .select(WORKFLOW_VERSION_SELECT_COLUMNS)
      .from(workflowVersions)
      .where(
        this.scopeWhere(
          workflowVersions.organizationId,
          scopedOrgId,
          eq(workflowVersions.workflowId, workflowId),
          predicate
        )
      );

    const row = rows[0];
    return row !== undefined ? mapWorkflowVersionRow(row) : undefined;
  }

  async findWorkflowVersionGlobalScoped(
    organizationId: string,
    workflowVersionId: string
  ): Promise<WorkflowVersionRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select(WORKFLOW_VERSION_SELECT_COLUMNS)
      .from(workflowVersions)
      .where(
        this.scopeWhere(
          workflowVersions.organizationId,
          scopedOrgId,
          eq(workflowVersions.id, workflowVersionId)
        )
      );

    const row = rows[0];
    return row !== undefined ? mapWorkflowVersionRow(row) : undefined;
  }
}
