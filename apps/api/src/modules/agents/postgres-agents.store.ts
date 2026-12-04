/**
 * @nexus/api - PostgreSQL Agents, Tool Permissions & Credentials Store (Drizzle ORM)
 * Phase 13 & Phase 14: Full tenant-scoped Agent CRUD, pagination/filtering, and lifecycle promotion
 */

import { ConflictException, Injectable } from '@nestjs/common';
import { type SQL, and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';

import {
  type AgentEvaluationMetrics,
  type AgentReleaseRow,
  type AgentStatus,
  type AgentVersionRow,
  agentCredentials,
  agentReleases,
  agentToolPermissions,
  agentVersions,
  agents,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type AgentCredentialRecord,
  type AgentRecord,
  type AgentReleaseRecord,
  type AgentToolPermissionRecord,
  type AgentVersionSnapshotRecord,
  AgentsStore,
  type CreateAgentCredentialRecordInput,
  type CreateAgentRecordInput,
  type CreateAgentReleaseInput,
  type ListAgentsFilter,
  type PagedAgentsResult,
  type UpdateDraftAgentInput,
} from './agents.store';

function isUniqueViolationError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const record = error as { readonly code?: unknown; readonly cause?: unknown };
  if (record.code === '23505') {
    return true;
  }

  if (typeof record.cause === 'object' && record.cause !== null) {
    return (record.cause as { readonly code?: unknown }).code === '23505';
  }

  return false;
}

const AGENT_SELECT_COLUMNS = {
  id: agents.id,
  organizationId: agents.organizationId,
  name: agents.name,
  description: agents.description,
  prompt: agents.prompt,
  status: agents.status,
  version: agents.version,
  modelConfig: agents.modelConfig,
  toolPermissions: agents.toolPermissions,
  scopes: agents.scopes,
  budgetLimit: agents.budgetLimit,
  evaluationSummary: agents.evaluationSummary,
  createdBy: agents.createdBy,
  createdAt: agents.createdAt,
  updatedAt: agents.updatedAt,
  deletedAt: agents.deletedAt,
} as const;

const TOOL_PERM_SELECT_COLUMNS = {
  id: agentToolPermissions.id,
  organizationId: agentToolPermissions.organizationId,
  agentId: agentToolPermissions.agentId,
  toolName: agentToolPermissions.toolName,
  allowed: agentToolPermissions.allowed,
  grantedBy: agentToolPermissions.grantedBy,
  grantedAt: agentToolPermissions.grantedAt,
} as const;

const CREDENTIAL_SELECT_COLUMNS = {
  id: agentCredentials.id,
  organizationId: agentCredentials.organizationId,
  agentId: agentCredentials.agentId,
  tokenHash: agentCredentials.tokenHash,
  scopes: agentCredentials.scopes,
  expiresAt: agentCredentials.expiresAt,
  revokedAt: agentCredentials.revokedAt,
  createdBy: agentCredentials.createdBy,
  createdAt: agentCredentials.createdAt,
} as const;

function mapAgentRow(row: {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly prompt: string;
  readonly status: AgentRecord['status'];
  readonly version: number;
  readonly modelConfig: AgentRecord['modelConfig'];
  readonly toolPermissions: readonly string[];
  readonly scopes: readonly string[];
  readonly budgetLimit: string;
  readonly evaluationSummary: AgentEvaluationMetrics;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}): AgentRecord {
  return {
    ...row,
    budgetLimit: Number.parseFloat(row.budgetLimit),
  };
}

@Injectable()
export class PostgresAgentsStore extends TenantScopedPgRepository implements AgentsStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createAgentScoped(input: CreateAgentRecordInput): Promise<AgentRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const uniqueTools = Array.from(new Set(input.toolPermissions));

    try {
      return await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(agents)
          .values({
            organizationId: scopedOrgId,
            name: input.name,
            description: input.description,
            prompt: input.prompt ?? '',
            status: 'draft',
            version: 1,
            modelConfig: input.modelConfig,
            toolPermissions: uniqueTools,
            scopes: [...(input.scopes ?? [])],
            budgetLimit: input.budgetLimit.toFixed(4),
            evaluationSummary: {},
            createdBy: input.createdBy,
          })
          .returning(AGENT_SELECT_COLUMNS);

        if (created === undefined) {
          throw new Error('Failed to create agent record');
        }

        if (uniqueTools.length > 0) {
          await tx.insert(agentToolPermissions).values(
            uniqueTools.map((toolName) => ({
              organizationId: scopedOrgId,
              agentId: created.id,
              toolName,
              allowed: true,
              grantedBy: input.createdBy,
            }))
          );
        }

        return mapAgentRow(created);
      });
    } catch (error: unknown) {
      if (isUniqueViolationError(error)) {
        throw new ConflictException(
          `An agent named "${input.name}" already exists in this organization`
        );
      }
      throw error;
    }
  }

  async listAgentsPagedScoped(
    organizationId: string,
    filter: ListAgentsFilter
  ): Promise<PagedAgentsResult> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const offset = (filter.page - 1) * filter.limit;

    const searchPattern =
      filter.search !== undefined && filter.search.trim().length > 0
        ? `%${filter.search.trim()}%`
        : undefined;

    const searchPredicate: SQL | undefined =
      searchPattern !== undefined
        ? or(ilike(agents.name, searchPattern), ilike(agents.description, searchPattern))
        : undefined;

    const whereClause = this.scopeWhere(
      agents.organizationId,
      scopedOrgId,
      isNull(agents.deletedAt),
      filter.status !== undefined ? eq(agents.status, filter.status) : undefined,
      searchPredicate
    );

    const [rows, countRows] = await Promise.all([
      db
        .select(AGENT_SELECT_COLUMNS)
        .from(agents)
        .where(whereClause)
        .orderBy(desc(agents.createdAt))
        .limit(filter.limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(agents)
        .where(whereClause),
    ]);

    return {
      items: rows.map((row) =>
        this.assertRecordBelongsToOrg(scopedOrgId, mapAgentRow(row), 'LIST_AGENTS', 'agents')
      ),
      total: countRows[0]?.count ?? 0,
    };
  }

  async findAgentByIdScoped(
    organizationId: string,
    agentId: string
  ): Promise<AgentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(AGENT_SELECT_COLUMNS)
      .from(agents)
      .where(
        this.scopeWhere(
          agents.organizationId,
          scopedOrgId,
          eq(agents.id, agentId),
          isNull(agents.deletedAt)
        )
      )
      .limit(1);

    const row = rows[0];
    return row !== undefined
      ? this.assertRecordBelongsToOrg(scopedOrgId, mapAgentRow(row), 'READ_AGENT', 'agents')
      : undefined;
  }

  async updateDraftAgentScoped(input: UpdateDraftAgentInput): Promise<AgentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const uniqueTools =
      input.toolPermissions !== undefined ? Array.from(new Set(input.toolPermissions)) : undefined;

    try {
      return await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(agents)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
            ...(input.modelConfig !== undefined ? { modelConfig: input.modelConfig } : {}),
            ...(uniqueTools !== undefined ? { toolPermissions: uniqueTools } : {}),
            ...(input.budgetLimit !== undefined
              ? { budgetLimit: input.budgetLimit.toFixed(4) }
              : {}),
            updatedAt: new Date(),
          })
          .where(
            this.scopeWhere(
              agents.organizationId,
              scopedOrgId,
              eq(agents.id, input.agentId),
              isNull(agents.deletedAt)
            )
          )
          .returning(AGENT_SELECT_COLUMNS);

        if (updated === undefined) {
          return undefined;
        }

        if (uniqueTools !== undefined) {
          await tx
            .delete(agentToolPermissions)
            .where(
              and(
                eq(agentToolPermissions.organizationId, scopedOrgId),
                eq(agentToolPermissions.agentId, input.agentId)
              )
            );

          if (uniqueTools.length > 0) {
            await tx.insert(agentToolPermissions).values(
              uniqueTools.map((toolName) => ({
                organizationId: scopedOrgId,
                agentId: input.agentId,
                toolName,
                allowed: true,
                grantedBy: input.updatedBy,
              }))
            );
          }
        }

        return mapAgentRow(updated);
      });
    } catch (error: unknown) {
      if (isUniqueViolationError(error)) {
        throw new ConflictException(
          `An agent named "${input.name ?? ''}" already exists in this organization`
        );
      }
      throw error;
    }
  }

  async updateEvaluationSummaryScoped(
    organizationId: string,
    agentId: string,
    evaluationSummary: AgentEvaluationMetrics
  ): Promise<AgentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .update(agents)
      .set({
        evaluationSummary,
        updatedAt: new Date(),
      })
      .where(
        this.scopeWhere(
          agents.organizationId,
          scopedOrgId,
          eq(agents.id, agentId),
          isNull(agents.deletedAt)
        )
      )
      .returning(AGENT_SELECT_COLUMNS);

    const row = rows[0];
    return row !== undefined ? mapAgentRow(row) : undefined;
  }

  async promoteAgentScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly targetStatus: AgentStatus;
    readonly nextVersion: number;
    readonly actorUserId: string;
  }): Promise<AgentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    return db.transaction(async (tx) => {
      const [promoted] = await tx
        .update(agents)
        .set({
          status: input.targetStatus,
          version: input.nextVersion,
          updatedAt: new Date(),
        })
        .where(
          this.scopeWhere(
            agents.organizationId,
            scopedOrgId,
            eq(agents.id, input.agentId),
            isNull(agents.deletedAt)
          )
        )
        .returning(AGENT_SELECT_COLUMNS);

      if (promoted === undefined) {
        return undefined;
      }

      await tx
        .insert(agentVersions)
        .values({
          organizationId: scopedOrgId,
          agentId: promoted.id,
          versionNumber: promoted.version,
          status: promoted.status,
          prompt: promoted.prompt,
          modelConfig: promoted.modelConfig,
          toolPermissions: promoted.toolPermissions,
          budgetLimit: promoted.budgetLimit,
          evaluationSummary: promoted.evaluationSummary,
          createdBy: input.actorUserId,
        })
        .onConflictDoNothing();

      return mapAgentRow(promoted);
    });
  }

  async softDeleteAgentScoped(
    organizationId: string,
    agentId: string
  ): Promise<AgentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .update(agents)
      .set({
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        this.scopeWhere(
          agents.organizationId,
          scopedOrgId,
          eq(agents.id, agentId),
          isNull(agents.deletedAt)
        )
      )
      .returning(AGENT_SELECT_COLUMNS);

    const row = rows[0];
    return row !== undefined ? mapAgentRow(row) : undefined;
  }

  async setAgentToolPermissionsScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly grantedBy: string;
    readonly toolPermissions: readonly string[];
  }): Promise<readonly AgentToolPermissionRecord[] | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const uniqueTools = Array.from(new Set(input.toolPermissions));

    return db.transaction(async (tx) => {
      const [updatedAgent] = await tx
        .update(agents)
        .set({
          toolPermissions: uniqueTools,
          updatedAt: new Date(),
        })
        .where(
          this.scopeWhere(
            agents.organizationId,
            scopedOrgId,
            eq(agents.id, input.agentId),
            isNull(agents.deletedAt)
          )
        )
        .returning({ id: agents.id });

      if (updatedAgent === undefined) {
        return undefined;
      }

      await tx
        .delete(agentToolPermissions)
        .where(
          and(
            eq(agentToolPermissions.organizationId, scopedOrgId),
            eq(agentToolPermissions.agentId, input.agentId)
          )
        );

      if (uniqueTools.length === 0) {
        return [];
      }

      return tx
        .insert(agentToolPermissions)
        .values(
          uniqueTools.map((toolName) => ({
            organizationId: scopedOrgId,
            agentId: input.agentId,
            toolName,
            allowed: true,
            grantedBy: input.grantedBy,
          }))
        )
        .returning(TOOL_PERM_SELECT_COLUMNS);
    });
  }

  async listAgentToolPermissionsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentToolPermissionRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(TOOL_PERM_SELECT_COLUMNS)
      .from(agentToolPermissions)
      .where(
        this.scopeWhere(
          agentToolPermissions.organizationId,
          scopedOrgId,
          eq(agentToolPermissions.agentId, agentId)
        )
      );

    return rows.map((row) =>
      this.assertRecordBelongsToOrg(scopedOrgId, row, 'LIST_AGENT_TOOLS', 'agent_tool_permissions')
    );
  }

  async createAgentCredentialScoped(
    input: CreateAgentCredentialRecordInput
  ): Promise<AgentCredentialRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const [created] = await db
      .insert(agentCredentials)
      .values({
        id: input.id,
        organizationId: scopedOrgId,
        agentId: input.agentId,
        tokenHash: input.tokenHash,
        scopes: [...input.scopes],
        expiresAt: input.expiresAt,
        createdBy: input.createdBy,
      })
      .returning(CREDENTIAL_SELECT_COLUMNS);

    if (created === undefined) {
      throw new Error('Failed to persist agent credential');
    }

    return created;
  }

  async findAgentCredentialByTokenHash(
    tokenHash: string
  ): Promise<AgentCredentialRecord | undefined> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select(CREDENTIAL_SELECT_COLUMNS)
      .from(agentCredentials)
      .where(eq(agentCredentials.tokenHash, tokenHash))
      .limit(1);

    return rows[0];
  }

  async listAgentCredentialsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentCredentialRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(CREDENTIAL_SELECT_COLUMNS)
      .from(agentCredentials)
      .where(
        this.scopeWhere(
          agentCredentials.organizationId,
          scopedOrgId,
          eq(agentCredentials.agentId, agentId)
        )
      )
      .orderBy(desc(agentCredentials.createdAt));

    return rows.map((row) =>
      this.assertRecordBelongsToOrg(scopedOrgId, row, 'LIST_AGENT_CREDS', 'agent_credentials')
    );
  }

  async revokeAgentCredentialScoped(
    organizationId: string,
    agentId: string,
    credentialId: string
  ): Promise<AgentCredentialRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .update(agentCredentials)
      .set({ revokedAt: new Date() })
      .where(
        this.scopeWhere(
          agentCredentials.organizationId,
          scopedOrgId,
          eq(agentCredentials.agentId, agentId),
          eq(agentCredentials.id, credentialId)
        )
      )
      .returning(CREDENTIAL_SELECT_COLUMNS);

    return rows[0];
  }

  async createReleaseScoped(input: CreateAgentReleaseInput): Promise<AgentReleaseRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const rows = await db
      .insert(agentReleases)
      .values({
        organizationId: scopedOrgId,
        agentId: input.agentId,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        versionNumber: input.versionNumber,
        previousVersionNumber: input.previousVersionNumber ?? null,
        canaryPercentage: input.canaryPercentage,
        canaryDurationMinutes: input.canaryDurationMinutes,
        releaseNotes: input.releaseNotes,
        reason: input.reason,
        promotedBy: input.promotedBy,
        approvedBy: input.approvedBy ?? null,
        isRollback: input.isRollback ?? false,
      })
      .returning();

    const created: AgentReleaseRow | undefined = rows[0];
    if (created === undefined) {
      throw new Error('Failed to insert agent release record');
    }

    return {
      id: created.id,
      organizationId: created.organizationId,
      agentId: created.agentId,
      fromStatus: created.fromStatus,
      toStatus: created.toStatus,
      versionNumber: created.versionNumber,
      previousVersionNumber: created.previousVersionNumber,
      canaryPercentage: created.canaryPercentage,
      canaryDurationMinutes: created.canaryDurationMinutes,
      releaseNotes: created.releaseNotes,
      reason: created.reason,
      promotedBy: created.promotedBy,
      approvedBy: created.approvedBy,
      isRollback: created.isRollback,
      createdAt: created.createdAt,
    };
  }

  async listReleasesScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentReleaseRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select()
      .from(agentReleases)
      .where(
        this.scopeWhere(
          agentReleases.organizationId,
          scopedOrgId,
          eq(agentReleases.agentId, agentId)
        )
      )
      .orderBy(desc(agentReleases.createdAt));

    return rows.map((row) => ({
      id: row.id,
      organizationId: row.organizationId,
      agentId: row.agentId,
      fromStatus: row.fromStatus,
      toStatus: row.toStatus,
      versionNumber: row.versionNumber,
      previousVersionNumber: row.previousVersionNumber,
      canaryPercentage: row.canaryPercentage,
      canaryDurationMinutes: row.canaryDurationMinutes,
      releaseNotes: row.releaseNotes,
      reason: row.reason,
      promotedBy: row.promotedBy,
      approvedBy: row.approvedBy,
      isRollback: row.isRollback,
      createdAt: row.createdAt,
    }));
  }

  async listAgentVersionsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentVersionSnapshotRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select()
      .from(agentVersions)
      .where(
        this.scopeWhere(
          agentVersions.organizationId,
          scopedOrgId,
          eq(agentVersions.agentId, agentId)
        )
      )
      .orderBy(desc(agentVersions.versionNumber));

    return rows.map((row: AgentVersionRow) => ({
      id: row.id,
      organizationId: row.organizationId,
      agentId: row.agentId,
      versionNumber: row.versionNumber,
      status: row.status,
      prompt: row.prompt,
      modelConfig: row.modelConfig,
      toolPermissions: row.toolPermissions,
      budgetLimit: Number(row.budgetLimit),
      evaluationSummary: row.evaluationSummary,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
    }));
  }

  async rollbackToVersionScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly targetVersion: AgentVersionSnapshotRecord;
    readonly nextVersion: number;
    readonly actorUserId: string;
  }): Promise<
    | {
        readonly agent: AgentRecord;
        readonly createdVersion: AgentVersionSnapshotRecord;
      }
    | undefined
  > {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    return db.transaction(async (tx) => {
      const [updated] = await tx
        .update(agents)
        .set({
          status: input.targetVersion.status,
          version: input.nextVersion,
          prompt: input.targetVersion.prompt,
          modelConfig: input.targetVersion.modelConfig,
          toolPermissions: [...input.targetVersion.toolPermissions],
          budgetLimit: String(input.targetVersion.budgetLimit),
          evaluationSummary: input.targetVersion.evaluationSummary,
          updatedAt: new Date(),
        })
        .where(
          this.scopeWhere(
            agents.organizationId,
            scopedOrgId,
            eq(agents.id, input.agentId),
            isNull(agents.deletedAt)
          )
        )
        .returning(AGENT_SELECT_COLUMNS);

      if (updated === undefined) {
        return undefined;
      }

      const [insertedVersion] = await tx
        .insert(agentVersions)
        .values({
          organizationId: scopedOrgId,
          agentId: updated.id,
          versionNumber: input.nextVersion,
          status: updated.status,
          prompt: updated.prompt,
          modelConfig: updated.modelConfig,
          toolPermissions: [...updated.toolPermissions],
          budgetLimit: String(updated.budgetLimit),
          evaluationSummary: updated.evaluationSummary,
          createdBy: input.actorUserId,
        })
        .returning();

      if (insertedVersion === undefined) {
        throw new Error('Failed to create immutable snapshot during agent rollback');
      }

      return {
        agent: mapAgentRow(updated),
        createdVersion: {
          id: insertedVersion.id,
          organizationId: insertedVersion.organizationId,
          agentId: insertedVersion.agentId,
          versionNumber: insertedVersion.versionNumber,
          status: insertedVersion.status,
          prompt: insertedVersion.prompt,
          modelConfig: insertedVersion.modelConfig,
          toolPermissions: insertedVersion.toolPermissions,
          budgetLimit: Number(insertedVersion.budgetLimit),
          evaluationSummary: insertedVersion.evaluationSummary,
          createdBy: insertedVersion.createdBy,
          createdAt: insertedVersion.createdAt,
        },
      };
    });
  }
}
