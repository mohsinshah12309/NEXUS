/**
 * @nexus/api - PostgreSQL Agents, Tool Permissions & Credentials Store (Drizzle ORM)
 * Phase 13: Tenant-scoped persistence for agent identities, tool permissions, and short-lived credentials
 */

import { ConflictException, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { agentCredentials, agentToolPermissions, agents } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type AgentCredentialRecord,
  type AgentRecord,
  type AgentToolPermissionRecord,
  AgentsStore,
  type CreateAgentCredentialRecordInput,
  type CreateAgentRecordInput,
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
  status: agents.status,
  version: agents.version,
  modelConfig: agents.modelConfig,
  toolPermissions: agents.toolPermissions,
  scopes: agents.scopes,
  budgetLimit: agents.budgetLimit,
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
  readonly status: AgentRecord['status'];
  readonly version: number;
  readonly modelConfig: AgentRecord['modelConfig'];
  readonly toolPermissions: readonly string[];
  readonly scopes: readonly string[];
  readonly budgetLimit: string;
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
            status: 'draft',
            version: 1,
            modelConfig: input.modelConfig,
            toolPermissions: uniqueTools,
            scopes: [...(input.scopes ?? [])],
            budgetLimit: input.budgetLimit.toFixed(4),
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

  async listAgentsScoped(organizationId: string): Promise<readonly AgentRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(AGENT_SELECT_COLUMNS)
      .from(agents)
      .where(this.scopeWhere(agents.organizationId, scopedOrgId, isNull(agents.deletedAt)))
      .orderBy(desc(agents.createdAt));

    return rows.map((row) =>
      this.assertRecordBelongsToOrg(scopedOrgId, mapAgentRow(row), 'LIST_AGENTS', 'agents')
    );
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
}
