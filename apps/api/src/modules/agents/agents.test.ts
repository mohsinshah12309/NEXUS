import crypto from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';

import {
  type AgentEvaluationMetrics,
  type AgentStatus,
  DEFAULT_AGENT_CREDENTIAL_TTL_SECONDS,
  type Permission,
  asOrganizationId,
  asUserId,
} from '@nexus/shared';

import { AuditService } from '../audit/audit.service';
import { type AuditLogRecord, AuditStore, type CreateAuditLogInput } from '../audit/audit.store';
import type { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequirePermission } from '../users/decorators/require-permission.decorator';
import { PermissionsGuard } from '../users/guards/permissions.guard';
import { UsersService } from '../users/users.service';
import {
  type AssignUserRolesInput,
  type OrgUserRecord,
  type UserRolesSummary,
  UsersStore,
} from '../users/users.store';

import { AgentsService, hashAgentCredentialToken } from './agents.service';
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
import { ActorAuthGuard } from './guards/actor-auth.guard';

const TEST_JWT_SECRET = '0123456789abcdef0123456789abcdef';

/**
 * In-memory AgentsStore test double for isolated Phase 13 & 14 unit testing.
 */
class InMemoryAgentsStore extends AgentsStore {
  readonly agents = new Map<string, AgentRecord>();
  readonly toolPerms = new Map<string, AgentToolPermissionRecord[]>();
  readonly credentials = new Map<string, AgentCredentialRecord>();
  readonly versions: AgentVersionSnapshotRecord[] = [];
  readonly releases: AgentReleaseRecord[] = [];

  async createAgentScoped(input: CreateAgentRecordInput): Promise<AgentRecord> {
    const duplicate = Array.from(this.agents.values()).find(
      (a) =>
        a.organizationId === input.organizationId && a.name === input.name && a.deletedAt === null
    );
    if (duplicate !== undefined) {
      throw new ConflictException(`Agent "${input.name}" already exists in this organization`);
    }

    const now = new Date();
    const id = crypto.randomUUID();
    const uniqueTools = Array.from(new Set(input.toolPermissions));
    const record: AgentRecord = {
      id,
      organizationId: input.organizationId,
      name: input.name,
      description: input.description,
      prompt: input.prompt ?? '',
      status: 'draft',
      version: 1,
      modelConfig: input.modelConfig,
      toolPermissions: uniqueTools,
      scopes: [...(input.scopes ?? [])],
      budgetLimit: input.budgetLimit,
      evaluationSummary: {},
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.agents.set(id, record);
    this.versions.push({
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      agentId: id,
      versionNumber: 1,
      status: 'draft',
      prompt: record.prompt,
      modelConfig: record.modelConfig,
      toolPermissions: record.toolPermissions,
      budgetLimit: record.budgetLimit,
      evaluationSummary: {},
      createdBy: input.createdBy,
      createdAt: now,
    });
    this.toolPerms.set(
      id,
      uniqueTools.map((toolName) => ({
        id: crypto.randomUUID(),
        organizationId: input.organizationId,
        agentId: id,
        toolName,
        allowed: true,
        grantedBy: input.createdBy,
        grantedAt: now,
      }))
    );
    return record;
  }

  async listAgentsPagedScoped(
    organizationId: string,
    filter: ListAgentsFilter
  ): Promise<PagedAgentsResult> {
    const query = filter.search?.trim().toLowerCase() ?? '';
    const filtered = Array.from(this.agents.values())
      .filter((a) => {
        if (a.organizationId !== organizationId || a.deletedAt !== null) {
          return false;
        }
        if (filter.status !== undefined && a.status !== filter.status) {
          return false;
        }
        if (
          query.length > 0 &&
          !a.name.toLowerCase().includes(query) &&
          !a.description.toLowerCase().includes(query)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const offset = (filter.page - 1) * filter.limit;
    return {
      items: filtered.slice(offset, offset + filter.limit),
      total: filtered.length,
    };
  }

  async findAgentByIdScoped(
    organizationId: string,
    agentId: string
  ): Promise<AgentRecord | undefined> {
    const record = this.agents.get(agentId);
    if (
      record === undefined ||
      record.organizationId !== organizationId ||
      record.deletedAt !== null
    ) {
      return undefined;
    }
    return record;
  }

  async updateDraftAgentScoped(input: UpdateDraftAgentInput): Promise<AgentRecord | undefined> {
    const existing = await this.findAgentByIdScoped(input.organizationId, input.agentId);
    if (existing === undefined) {
      return undefined;
    }
    if (existing.status !== 'draft') {
      throw new ConflictException(
        `Agent "${existing.name}" is in "${existing.status}" status; only draft agents can be edited freely`
      );
    }

    if (input.name !== undefined && input.name !== existing.name) {
      const duplicate = Array.from(this.agents.values()).find(
        (a) =>
          a.organizationId === input.organizationId &&
          a.name === input.name &&
          a.id !== input.agentId &&
          a.deletedAt === null
      );
      if (duplicate !== undefined) {
        throw new ConflictException(`Agent "${input.name}" already exists in this organization`);
      }
    }

    const nextTools =
      input.toolPermissions !== undefined
        ? Array.from(new Set(input.toolPermissions))
        : existing.toolPermissions;

    const updated: AgentRecord = {
      ...existing,
      name: input.name ?? existing.name,
      description: input.description ?? existing.description,
      prompt: input.prompt ?? existing.prompt,
      modelConfig: input.modelConfig ?? existing.modelConfig,
      toolPermissions: nextTools,
      budgetLimit: input.budgetLimit ?? existing.budgetLimit,
      updatedAt: new Date(),
    };
    this.agents.set(input.agentId, updated);

    if (input.toolPermissions !== undefined) {
      const now = new Date();
      this.toolPerms.set(
        input.agentId,
        nextTools.map((toolName) => ({
          id: crypto.randomUUID(),
          organizationId: input.organizationId,
          agentId: input.agentId,
          toolName,
          allowed: true,
          grantedBy: input.updatedBy,
          grantedAt: now,
        }))
      );
    }

    return updated;
  }

  async updateEvaluationSummaryScoped(
    organizationId: string,
    agentId: string,
    evaluationSummary: AgentEvaluationMetrics
  ): Promise<AgentRecord | undefined> {
    const existing = await this.findAgentByIdScoped(organizationId, agentId);
    if (existing === undefined) {
      return undefined;
    }
    const updated: AgentRecord = {
      ...existing,
      evaluationSummary,
      updatedAt: new Date(),
    };
    this.agents.set(agentId, updated);
    return updated;
  }

  async promoteAgentScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly targetStatus: AgentStatus;
    readonly nextVersion: number;
    readonly actorUserId: string;
  }): Promise<AgentRecord | undefined> {
    const existing = await this.findAgentByIdScoped(input.organizationId, input.agentId);
    if (existing === undefined) {
      return undefined;
    }
    const promoted: AgentRecord = {
      ...existing,
      status: input.targetStatus,
      version: input.nextVersion,
      updatedAt: new Date(),
    };
    this.agents.set(input.agentId, promoted);
    this.versions.push({
      id: crypto.randomUUID(),
      organizationId: promoted.organizationId,
      agentId: promoted.id,
      versionNumber: promoted.version,
      status: promoted.status,
      prompt: promoted.prompt,
      modelConfig: promoted.modelConfig,
      toolPermissions: promoted.toolPermissions,
      budgetLimit: promoted.budgetLimit,
      evaluationSummary: promoted.evaluationSummary,
      createdBy: input.actorUserId,
      createdAt: new Date(),
    });
    return promoted;
  }

  async softDeleteAgentScoped(
    organizationId: string,
    agentId: string
  ): Promise<AgentRecord | undefined> {
    const record = await this.findAgentByIdScoped(organizationId, agentId);
    if (record === undefined) {
      return undefined;
    }
    const deleted: AgentRecord = { ...record, deletedAt: new Date(), updatedAt: new Date() };
    this.agents.set(agentId, deleted);
    return deleted;
  }

  async setAgentToolPermissionsScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly grantedBy: string;
    readonly toolPermissions: readonly string[];
  }): Promise<readonly AgentToolPermissionRecord[] | undefined> {
    const existing = await this.findAgentByIdScoped(input.organizationId, input.agentId);
    if (existing === undefined) {
      return undefined;
    }
    const uniqueTools = Array.from(new Set(input.toolPermissions));
    this.agents.set(input.agentId, {
      ...existing,
      toolPermissions: uniqueTools,
      updatedAt: new Date(),
    });
    const now = new Date();
    const list = uniqueTools.map((toolName) => ({
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      agentId: input.agentId,
      toolName,
      allowed: true,
      grantedBy: input.grantedBy,
      grantedAt: now,
    }));
    this.toolPerms.set(input.agentId, list);
    return list;
  }

  async listAgentToolPermissionsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentToolPermissionRecord[]> {
    return (this.toolPerms.get(agentId) ?? []).filter((p) => p.organizationId === organizationId);
  }

  async createAgentCredentialScoped(
    input: CreateAgentCredentialRecordInput
  ): Promise<AgentCredentialRecord> {
    const record: AgentCredentialRecord = {
      id: input.id,
      organizationId: input.organizationId,
      agentId: input.agentId,
      tokenHash: input.tokenHash,
      scopes: [...input.scopes],
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdBy: input.createdBy,
      createdAt: new Date(),
    };
    this.credentials.set(record.id, record);
    return record;
  }

  async findAgentCredentialByTokenHash(
    tokenHash: string
  ): Promise<AgentCredentialRecord | undefined> {
    return Array.from(this.credentials.values()).find((c) => c.tokenHash === tokenHash);
  }

  async listAgentCredentialsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentCredentialRecord[]> {
    return Array.from(this.credentials.values()).filter(
      (c) => c.organizationId === organizationId && c.agentId === agentId
    );
  }

  async revokeAgentCredentialScoped(
    organizationId: string,
    agentId: string,
    credentialId: string
  ): Promise<AgentCredentialRecord | undefined> {
    const cred = this.credentials.get(credentialId);
    if (cred === undefined || cred.organizationId !== organizationId || cred.agentId !== agentId) {
      return undefined;
    }
    const revoked: AgentCredentialRecord = { ...cred, revokedAt: new Date() };
    this.credentials.set(credentialId, revoked);
    return revoked;
  }

  async createReleaseScoped(input: CreateAgentReleaseInput): Promise<AgentReleaseRecord> {
    const row: AgentReleaseRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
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
      createdAt: new Date(),
    };
    this.releases.unshift(row);
    return row;
  }

  async listReleasesScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentReleaseRecord[]> {
    return this.releases.filter(
      (r) => r.organizationId === organizationId && r.agentId === agentId
    );
  }

  async listAgentVersionsScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly AgentVersionSnapshotRecord[]> {
    return this.versions
      .filter((v) => v.organizationId === organizationId && v.agentId === agentId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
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
    const existing = await this.findAgentByIdScoped(input.organizationId, input.agentId);
    if (existing === undefined) {
      return undefined;
    }

    const updated: AgentRecord = {
      ...existing,
      status: input.targetVersion.status,
      version: input.nextVersion,
      prompt: input.targetVersion.prompt,
      modelConfig: input.targetVersion.modelConfig,
      toolPermissions: [...input.targetVersion.toolPermissions],
      budgetLimit: input.targetVersion.budgetLimit,
      evaluationSummary: input.targetVersion.evaluationSummary,
      updatedAt: new Date(),
    };
    this.agents.set(input.agentId, updated);

    const createdVersion: AgentVersionSnapshotRecord = {
      id: crypto.randomUUID(),
      organizationId: updated.organizationId,
      agentId: updated.id,
      versionNumber: input.nextVersion,
      status: updated.status,
      prompt: updated.prompt,
      modelConfig: updated.modelConfig,
      toolPermissions: updated.toolPermissions,
      budgetLimit: updated.budgetLimit,
      evaluationSummary: updated.evaluationSummary,
      createdBy: input.actorUserId,
      createdAt: new Date(),
    };
    this.versions.push(createdVersion);
    return { agent: updated, createdVersion };
  }
}

class InMemoryAuditStore extends AuditStore {
  readonly logs: AuditLogRecord[] = [];

  async insertAuditLog(input: CreateAuditLogInput): Promise<AuditLogRecord> {
    const entry: AuditLogRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      actorUserId: input.actorUserId ?? null,
      actorEmail: input.actorEmail ?? null,
      action: input.action,
      resource: input.resource,
      requiredPermission: input.requiredPermission ?? null,
      outcome: input.outcome,
      reason: input.reason,
      requestId: input.requestId ?? null,
      ipAddress: input.ipAddress ?? null,
      createdAt: new Date(),
    };
    this.logs.push(entry);
    return entry;
  }

  async listAuditLogsScoped(organizationId: string): Promise<readonly AuditLogRecord[]> {
    return this.logs.filter((l) => l.organizationId === organizationId);
  }
}

class InMemoryUsersStore extends UsersStore {
  readonly users = new Map<string, UserRolesSummary>();

  setUser(summary: UserRolesSummary): void {
    this.users.set(`${summary.organizationId}:${summary.userId}`, summary);
  }

  async listOrganizationUsersScoped(): Promise<readonly OrgUserRecord[]> {
    return [];
  }

  async getUserRolesAndPermissionsScoped(
    organizationId: string,
    userId: string
  ): Promise<UserRolesSummary | undefined> {
    return this.users.get(`${organizationId}:${userId}`);
  }

  async assignUserRolesScoped(_input: AssignUserRolesInput): Promise<UserRolesSummary | undefined> {
    return undefined;
  }
}

function createAgentExecutionContext(
  request: Record<string, unknown>,
  requiredPermissions: readonly Permission[]
): ExecutionContext {
  class ExecutionProbe {
    createExecution(): void {
      // metadata carrier
    }
  }
  const descriptor = Object.getOwnPropertyDescriptor(ExecutionProbe.prototype, 'createExecution');
  if (descriptor === undefined) {
    throw new Error('Missing descriptor');
  }
  RequirePermission(...requiredPermissions)(
    ExecutionProbe.prototype,
    'createExecution',
    descriptor
  );
  const handler = ExecutionProbe.prototype.createExecution;
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getHandler: () => handler,
    getClass: () => ExecutionProbe,
  } as unknown as ExecutionContext;
}

describe('Phase 13 Agent Identity, Credentials & Least-Privilege unit tests', () => {
  const orgA = asOrganizationId('11111111-1111-4111-8111-111111111111');
  const orgB = asOrganizationId('22222222-2222-4222-8222-222222222222');
  const adminUser = asUserId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  const developerUser = asUserId('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

  function createFixture(): {
    readonly store: InMemoryAgentsStore;
    readonly usersStore: InMemoryUsersStore;
    readonly auditStore: InMemoryAuditStore;
    readonly jwtService: JwtService;
    readonly agentsService: AgentsService;
    readonly actorGuard: ActorAuthGuard;
    readonly permissionsGuard: PermissionsGuard;
  } {
    process.env['JWT_SECRET'] = TEST_JWT_SECRET;
    const store = new InMemoryAgentsStore();
    const usersStore = new InMemoryUsersStore();
    usersStore.setUser({
      organizationId: orgA,
      userId: adminUser,
      roles: ['admin'],
      permissions: [
        'agents:read',
        'agents:write',
        'executions:read',
        'executions:write',
        'executions:approve',
        'evaluations:run',
      ],
    });
    usersStore.setUser({
      organizationId: orgA,
      userId: developerUser,
      roles: ['developer'],
      permissions: [
        'agents:read',
        'agents:write',
        'executions:read',
        'executions:write',
        'evaluations:run',
      ],
    });

    const usersService = new UsersService(usersStore);
    const auditStore = new InMemoryAuditStore();
    const jwtService = new JwtService();
    const agentsService = new AgentsService(store, jwtService, usersService);
    const noopJwtGuard = { canActivate: async () => false } as unknown as JwtAuthGuard;
    const actorGuard = new ActorAuthGuard(noopJwtGuard, agentsService);
    const permissionsGuard = new PermissionsGuard(
      new Reflector(),
      usersService,
      new AuditService(auditStore)
    );
    return {
      store,
      usersStore,
      auditStore,
      jwtService,
      agentsService,
      actorGuard,
      permissionsGuard,
    };
  }

  it('should issue 1-hour scoped credentials, reject admin scopes, and enforce expiration & revocation', async () => {
    const { store, jwtService, agentsService } = createFixture();
    const creator = {
      userId: adminUser,
      organizationId: orgA,
      email: 'admin@nexus.dev',
      role: 'admin' as const,
    };

    const agent = await agentsService.createAgent(creator, {
      name: 'Triage Bot',
      description: 'Read-only log triager',
      modelConfig: { provider: 'ollama', model: 'llama3.1:8b', temperature: 0.1, maxTokens: 1024 },
      toolPermissions: ['read-logs'],
      budgetLimit: 10,
    });

    await expect(
      agentsService.issueCredential(creator, agent.id, { scopes: ['admin'], ttlSeconds: 3600 })
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      agentsService.issueCredential(creator, agent.id, {
        scopes: ['settings:write'],
        ttlSeconds: 3600,
      })
    ).rejects.toBeInstanceOf(ForbiddenException);

    const issued = await agentsService.issueCredential(creator, agent.id, {
      scopes: ['executions:read'],
      ttlSeconds: DEFAULT_AGENT_CREDENTIAL_TTL_SECONDS,
    });
    expect(issued.expiresIn).toBe(3600);

    const decoded = jwtService.verify<{ exp: number; iat: number; type: string }>(issued.token, {
      secret: TEST_JWT_SECRET,
    });
    expect(decoded.type).toBe('agent');
    expect(decoded.exp - decoded.iat).toBe(3600);

    const verified = await agentsService.verifyAgentCredential(issued.token);
    expect(verified.agentId).toBe(agent.id);
    expect(verified.scopes).toEqual(['executions:read']);

    // Force DB expiry
    const credRecord = store.credentials.get(issued.id);
    if (credRecord === undefined) throw new Error('Expected credential');
    expect(credRecord.tokenHash).toBe(hashAgentCredentialToken(issued.token));
    store.credentials.set(issued.id, { ...credRecord, expiresAt: new Date(Date.now() - 1000) });

    await expect(agentsService.verifyAgentCredential(issued.token)).rejects.toBeInstanceOf(
      UnauthorizedException
    );

    // Revocation
    const second = await agentsService.issueCredential(creator, agent.id, {
      scopes: ['executions:write'],
      ttlSeconds: 3600,
    });
    await agentsService.revokeCredential(orgA, agent.id, second.id);
    await expect(agentsService.verifyAgentCredential(second.token)).rejects.toBeInstanceOf(
      UnauthorizedException
    );
  });

  it('should block agents without executions:write from creating executions, prevent tool bypasses, and block impersonation', async () => {
    const { auditStore, agentsService, actorGuard, permissionsGuard } = createFixture();
    const creator = {
      userId: adminUser,
      organizationId: orgA,
      email: 'admin@nexus.dev',
      role: 'admin' as const,
    };

    const agentA = await agentsService.createAgent(creator, {
      name: 'Agent A',
      description: 'Scoped to read-logs',
      modelConfig: { provider: 'ollama', model: 'llama3.1:8b', temperature: 0.1, maxTokens: 1024 },
      toolPermissions: ['read-logs'],
      budgetLimit: 10,
    });
    const agentB = await agentsService.createAgent(creator, {
      name: 'Agent B',
      description: 'Has restart-service',
      modelConfig: { provider: 'ollama', model: 'llama3.1:8b', temperature: 0.1, maxTokens: 1024 },
      toolPermissions: ['restart-service'],
      budgetLimit: 10,
    });

    const readOnlyCred = await agentsService.issueCredential(creator, agentA.id, {
      scopes: ['executions:read'],
      ttlSeconds: 3600,
    });

    const readOnlyReq: Record<string, unknown> = {
      method: 'POST',
      originalUrl: '/api/v1/executions',
      headers: { authorization: `Bearer ${readOnlyCred.token}` },
    };
    const readOnlyCtx = createAgentExecutionContext(readOnlyReq, ['executions:write']);
    expect(await actorGuard.canActivate(readOnlyCtx)).toBe(true);
    await expect(permissionsGuard.canActivate(readOnlyCtx)).rejects.toBeInstanceOf(
      ForbiddenException
    );
    expect(auditStore.logs).toHaveLength(1);
    expect(auditStore.logs[0]?.requiredPermission).toBe('executions:write');

    // Cross-org X-Org-Id spoofing blocked even with valid agent credential
    await expect(
      actorGuard.canActivate(
        createAgentExecutionContext(
          {
            headers: {
              authorization: `Bearer ${readOnlyCred.token}`,
              'x-org-id': orgB,
            },
          },
          ['executions:write']
        )
      )
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Tool permissions & impersonation checks emit OpenTelemetry span
    const okTool = await agentsService.evaluateToolAccess({
      organizationId: orgA,
      agentId: agentA.id,
      toolName: 'read-logs',
      actorAgentId: agentA.id,
      credentialId: readOnlyCred.id,
    });
    expect(okTool.allowed).toBe(true);
    expect(okTool.traceSpanId.length).toBeGreaterThan(0);

    await expect(
      agentsService.evaluateToolAccess({
        organizationId: orgA,
        agentId: agentA.id,
        toolName: 'restart-service',
        actorAgentId: agentA.id,
        credentialId: readOnlyCred.id,
      })
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      agentsService.evaluateToolAccess({
        organizationId: orgA,
        agentId: agentB.id,
        toolName: 'restart-service',
        actorAgentId: agentA.id,
        credentialId: readOnlyCred.id,
      })
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(agentsService.getAgent(orgB, agentA.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Phase 14: supports pagination, search/status filtering, readiness scorecards, draft-only PATCH, gated promotion, and soft delete', async () => {
    const { agentsService } = createFixture();
    const devCreator = {
      userId: developerUser,
      organizationId: orgA,
      email: 'dev@nexus.dev',
      role: 'developer' as const,
    };
    const adminApprover = {
      userId: adminUser,
      organizationId: orgA,
      email: 'admin@nexus.dev',
      role: 'admin' as const,
    };

    const a1 = await agentsService.createAgent(devCreator, {
      name: 'Support Triager',
      description: 'Routes incoming support tickets',
      prompt: 'Classify support tickets safely.',
      modelConfig: { provider: 'ollama', model: 'llama3.1:8b', temperature: 0.2, maxTokens: 1024 },
      toolPermissions: ['read-tickets', 'search-kb'],
      budgetLimit: 25,
    });
    expect(a1.status).toBe('draft');
    expect(a1.readinessScorecard?.status).toBe('not_ready');
    expect(a1.readinessScorecard?.evaluationPassed).toBe(false);

    // Unique name per org enforced
    await expect(
      agentsService.createAgent(devCreator, {
        name: 'Support Triager',
        description: 'Duplicate name',
        modelConfig: {
          provider: 'ollama',
          model: 'llama3.1:8b',
          temperature: 0.2,
          maxTokens: 1024,
        },
        toolPermissions: [],
        budgetLimit: 10,
      })
    ).rejects.toBeInstanceOf(ConflictException);

    const a2 = await agentsService.createAgent(devCreator, {
      name: 'Billing Auditor',
      description: 'Audits monthly invoices',
      modelConfig: { provider: 'ollama', model: 'llama3.1:8b', temperature: 0.1, maxTokens: 2048 },
      toolPermissions: ['read-invoices'],
      budgetLimit: 50,
    });

    // Pagination & filtering
    const page1 = await agentsService.listAgents(orgA, { page: 1, limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.pagination.total).toBe(2);
    expect(page1.pagination.totalPages).toBe(2);
    expect(page1.pagination.hasNext).toBe(true);

    const filtered = await agentsService.listAgents(orgA, {
      page: 1,
      limit: 20,
      status: 'draft',
      search: 'billing',
    });
    expect(filtered.items.map((item) => item.id)).toEqual([a2.id]);

    // GET details includes explicit tool permission details and scorecard
    const details = await agentsService.getAgent(orgA, a1.id);
    expect(details.toolPermissions).toEqual(['read-tickets', 'search-kb']);
    expect(details.toolPermissionDetails).toHaveLength(2);
    expect(details.readinessScorecard?.status).toBe('not_ready');

    // Draft PATCH succeeds
    const updated = await agentsService.updateAgent(devCreator, a1.id, {
      description: 'Routes and tags support tickets',
      toolPermissions: ['read-tickets'],
    });
    expect(updated.description).toBe('Routes and tags support tickets');
    expect(updated.toolPermissions).toEqual(['read-tickets']);

    // Cannot promote to staging without passing evaluation
    await expect(
      agentsService.promoteAgent(devCreator, a1.id, { targetStatus: 'staging' })
    ).rejects.toBeInstanceOf(BadRequestException);

    // Run evaluation with passRate >= 0.85 and promptInjectionPassed=true
    const evaluated = await agentsService.evaluateAgent(devCreator, a1.id, {
      passRate: 0.92,
      promptInjectionPassed: true,
    });
    expect(evaluated.readinessScorecard?.status).toBe('ready_for_staging');
    expect(evaluated.readinessScorecard?.evaluationPassed).toBe(true);

    // Direct draft -> production is disallowed
    await expect(
      agentsService.promoteAgent(adminApprover, a1.id, { targetStatus: 'production' })
    ).rejects.toBeInstanceOf(BadRequestException);

    // Promote draft -> staging
    const staged = await agentsService.promoteAgent(devCreator, a1.id, { targetStatus: 'staging' });
    expect(staged.status).toBe('staging');
    expect(staged.version).toBe(2);
    expect(staged.readinessScorecard?.status).toBe('ready_for_staging');

    // Non-draft agents cannot be edited freely via PATCH
    await expect(
      agentsService.updateAgent(devCreator, a1.id, { description: 'Attempted live mutation' })
    ).rejects.toBeInstanceOf(ConflictException);

    // Developer without executions:approve cannot promote to production
    await expect(
      agentsService.promoteAgent(devCreator, a1.id, { targetStatus: 'production' })
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Admin with executions:approve can promote staging -> production
    const prod = await agentsService.promoteAgent(adminApprover, a1.id, {
      targetStatus: 'production',
    });
    expect(prod.status).toBe('production');
    expect(prod.version).toBe(3);
    expect(prod.readinessScorecard?.status).toBe('production_ready');

    // Soft delete hides agent from GET & list
    const deleted = await agentsService.deleteAgent(orgA, a2.id);
    expect(deleted.deleted).toBe(true);
    await expect(agentsService.getAgent(orgA, a2.id)).rejects.toBeInstanceOf(NotFoundException);
    const afterDelete = await agentsService.listAgents(orgA, { page: 1, limit: 20 });
    expect(afterDelete.items.map((i) => i.id)).toEqual([a1.id]);
  });

  it('Phase 45: computes weighted readiness scorecard (30/25/20/25) and blocks high-risk agent promotion when authorization tests fail even with high score', async () => {
    const { agentsService } = createFixture();
    const devCreator = {
      userId: developerUser,
      organizationId: orgA,
      email: 'dev@nexus.dev',
      role: 'developer' as const,
    };

    const created = await agentsService.createAgent(devCreator, {
      name: 'High Risk Remediation Agent',
      description: 'Restarts degraded DB pods',
      prompt: 'Safely restart degraded workloads after approval',
      modelConfig: {
        provider: 'openai',
        model: 'gpt-4o',
        temperature: 0.1,
        maxTokens: 2048,
      },
      toolPermissions: ['restart-service'],
      budgetLimit: 50,
    });

    // High score (100% eval, tests, ops, promptInjection) EXCEPT authorizationTestsPassed=false for riskLevel=high!
    const failedAuthEval = await agentsService.evaluateAgent(devCreator, created.id, {
      passRate: 1,
      promptInjectionPassed: true,
      unitTestsPassed: true,
      integrationTestsPassed: true,
      authorizationTestsPassed: false,
      toolPermissionsVerified: true,
      approvalPolicyConfigured: true,
      rollbackConfigured: true,
      observabilityConfigured: true,
      riskLevel: 'high',
    });

    expect(failedAuthEval.readinessScorecard?.highRiskBlocked).toBe(true);
    expect(failedAuthEval.readinessScorecard?.readinessScore).toBe(90);
    expect(failedAuthEval.readinessScorecard?.categoryScores).toEqual({
      tests: 30,
      eval: 25,
      security: 10,
      ops: 25,
    });
    expect(failedAuthEval.readinessScorecard?.checklist).toHaveLength(8);

    const fetchedReadiness = await agentsService.getReadinessScorecard(orgA, created.id);
    expect(fetchedReadiness.highRiskBlocked).toBe(true);

    // Must block promotion despite weighted numeric score = 90 >= 80!
    await expect(
      agentsService.promoteAgent(devCreator, created.id, { targetStatus: 'staging' })
    ).rejects.toThrow('High-risk agent cannot deploy: authorization tests failed');

    // Fixing authorization tests unlocks 100/100 score & promotion
    const passedEval = await agentsService.evaluateAgent(devCreator, created.id, {
      passRate: 1,
      promptInjectionPassed: true,
      authorizationTestsPassed: true,
      riskLevel: 'high',
    });
    expect(passedEval.readinessScorecard?.readinessScore).toBe(100);
    expect(passedEval.readinessScorecard?.highRiskBlocked).toBe(false);

    const promoted = await agentsService.promoteAgent(devCreator, created.id, {
      targetStatus: 'staging',
    });
    expect(promoted.status).toBe('staging');
  });

  it('Phase 46: enforces promote-to-staging and promote-to-production gates, canary 10% config, release notes diff & release audit', async () => {
    const { agentsService } = createFixture();
    const devCreator = {
      userId: developerUser,
      organizationId: orgA,
      email: 'dev@nexus.dev',
      role: 'developer' as const,
    };
    const adminApprover = {
      userId: adminUser,
      organizationId: orgA,
      email: 'admin@nexus.dev',
      role: 'admin' as const,
    };

    const agent = await agentsService.createAgent(devCreator, {
      name: 'Release Managed Agent',
      description: 'Formal release test agent',
      prompt: 'Triage alerts v1',
      modelConfig: {
        provider: 'ollama',
        model: 'llama3.1:8b',
        temperature: 0.2,
        maxTokens: 1024,
      },
      toolPermissions: ['read-logs'],
      budgetLimit: 40,
    });

    await expect(
      agentsService.promoteToStaging(devCreator, agent.id, { comment: 'untested release' })
    ).rejects.toBeInstanceOf(BadRequestException);

    await agentsService.updateAgent(devCreator, agent.id, {
      prompt: 'Triage alerts v2 with stricter sanitization',
      toolPermissions: ['read-logs', 'query-metrics'],
    });
    await agentsService.evaluateAgent(devCreator, agent.id, {
      passRate: 0.96,
      promptInjectionPassed: true,
    });

    const staged = await agentsService.promoteToStaging(devCreator, agent.id, {
      comment: 'Passed 96% eval suite',
    });
    expect(staged.agent.status).toBe('staging');
    expect(staged.release.toStatus).toBe('staging');
    expect(staged.release.releaseNotes.promptChanged).toBe(true);
    expect(staged.release.releaseNotes.toolsAdded).toEqual(['query-metrics']);

    const prod = await agentsService.promoteToProduction(adminApprover, agent.id, {
      comment: 'Canary rollout to 10% prod traffic',
      canaryPercentage: 10,
      canaryDurationMinutes: 60,
    });
    expect(prod.agent.status).toBe('production');
    expect(prod.release.canaryPercentage).toBe(10);
    expect(prod.release.canaryDurationMinutes).toBe(60);
    expect(prod.release.approvedBy).toBe(adminUser);

    const history = await agentsService.listReleases(orgA, agent.id);
    expect(history).toHaveLength(2);
  });

  it('Phase 47: lists immutable versions, compares prompt/config diffs, and executes instant rollback with fresh execution context & audit trail', async () => {
    const { agentsService } = createFixture();
    const devCreator = {
      userId: developerUser,
      organizationId: orgA,
      email: 'dev@nexus.dev',
      role: 'developer' as const,
    };
    const adminApprover = {
      userId: adminUser,
      organizationId: orgA,
      email: 'admin@nexus.dev',
      role: 'admin' as const,
    };

    const agent = await agentsService.createAgent(devCreator, {
      name: 'Versioned Rollback Agent',
      description: 'Tests immutable versioning & rollback',
      prompt: 'Safe v1 triage prompt',
      modelConfig: {
        provider: 'ollama',
        model: 'llama3.1:8b',
        temperature: 0.1,
        maxTokens: 1024,
      },
      toolPermissions: ['read-logs'],
      budgetLimit: 25,
    });

    await agentsService.evaluateAgent(devCreator, agent.id, {
      passRate: 0.94,
      promptInjectionPassed: true,
    });
    const staged = await agentsService.promoteToStaging(devCreator, agent.id, {
      comment: 'Stage v2',
    });

    // Simulate draft iteration back to draft -> updated prompt/tools -> v3 staging -> v4 production
    await agentsService.promoteAgent(devCreator, agent.id, { targetStatus: 'draft' });
    await agentsService.updateAgent(devCreator, agent.id, {
      prompt: 'Experimental v3 triage prompt',
      toolPermissions: ['read-logs', 'query-metrics'],
      modelConfig: {
        provider: 'openai',
        model: 'gpt-4o',
        temperature: 0.3,
        maxTokens: 2048,
      },
    });
    await agentsService.promoteToStaging(devCreator, agent.id, { comment: 'Stage v4' });
    await agentsService.promoteToProduction(adminApprover, agent.id, {
      comment: 'Prod v5',
      canaryPercentage: 10,
    });

    const versions = await agentsService.listVersions(orgA, agent.id);
    expect(versions.length).toBeGreaterThanOrEqual(4);

    const diff = await agentsService.diffVersions({
      organizationId: orgA,
      agentId: agent.id,
      from: String(staged.agent.version),
      to: String(versions[0]?.versionNumber ?? 5),
    });
    expect(diff.diff.promptChanged).toBe(true);
    expect(diff.diff.modelChanged).toBe(true);
    expect(diff.diff.toolsAdded).toEqual(['query-metrics']);

    const rolledBack = await agentsService.rollbackAgent(
      adminApprover,
      agent.id,
      String(staged.agent.version),
      { reason: 'Latency spike in gpt-4o canary deployment' }
    );
    expect(rolledBack.restoredFromVersionNumber).toBe(staged.agent.version);
    expect(rolledBack.agent.prompt).toBe('Safe v1 triage prompt');
    expect(rolledBack.agent.modelConfig.model).toBe('llama3.1:8b');
    expect(rolledBack.release.isRollback).toBe(true);
    expect(rolledBack.newExecutionContext.regeneratedIdempotencyKeys.length).toBe(3);
  });
});
