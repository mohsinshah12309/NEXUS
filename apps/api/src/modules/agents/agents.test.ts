import crypto from 'node:crypto';

import {
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';

import {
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
  type AgentToolPermissionRecord,
  AgentsStore,
  type CreateAgentCredentialRecordInput,
  type CreateAgentRecordInput,
} from './agents.store';
import { ActorAuthGuard } from './guards/actor-auth.guard';

const TEST_JWT_SECRET = '0123456789abcdef0123456789abcdef';

/**
 * In-memory AgentsStore test double for isolated Phase 13 unit testing.
 */
class InMemoryAgentsStore extends AgentsStore {
  readonly agents = new Map<string, AgentRecord>();
  readonly toolPerms = new Map<string, AgentToolPermissionRecord[]>();
  readonly credentials = new Map<string, AgentCredentialRecord>();

  async createAgentScoped(input: CreateAgentRecordInput): Promise<AgentRecord> {
    const now = new Date();
    const id = crypto.randomUUID();
    const uniqueTools = Array.from(new Set(input.toolPermissions));
    const record: AgentRecord = {
      id,
      organizationId: input.organizationId,
      name: input.name,
      description: input.description,
      status: 'draft',
      version: 1,
      modelConfig: input.modelConfig,
      toolPermissions: uniqueTools,
      scopes: [...(input.scopes ?? [])],
      budgetLimit: input.budgetLimit,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.agents.set(id, record);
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

  async listAgentsScoped(organizationId: string): Promise<readonly AgentRecord[]> {
    return Array.from(this.agents.values()).filter(
      (a) => a.organizationId === organizationId && a.deletedAt === null
    );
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

class EmptyUsersStore extends UsersStore {
  async listOrganizationUsersScoped(): Promise<readonly OrgUserRecord[]> {
    return [];
  }
  async getUserRolesAndPermissionsScoped(): Promise<UserRolesSummary | undefined> {
    return undefined;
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

  function createFixture(): {
    readonly store: InMemoryAgentsStore;
    readonly auditStore: InMemoryAuditStore;
    readonly jwtService: JwtService;
    readonly agentsService: AgentsService;
    readonly actorGuard: ActorAuthGuard;
    readonly permissionsGuard: PermissionsGuard;
  } {
    process.env['JWT_SECRET'] = TEST_JWT_SECRET;
    const store = new InMemoryAgentsStore();
    const auditStore = new InMemoryAuditStore();
    const jwtService = new JwtService();
    const agentsService = new AgentsService(store, jwtService);
    const noopJwtGuard = { canActivate: async () => false } as unknown as JwtAuthGuard;
    const actorGuard = new ActorAuthGuard(noopJwtGuard, agentsService);
    const permissionsGuard = new PermissionsGuard(
      new Reflector(),
      new UsersService(new EmptyUsersStore()),
      new AuditService(auditStore)
    );
    return { store, auditStore, jwtService, agentsService, actorGuard, permissionsGuard };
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
});
