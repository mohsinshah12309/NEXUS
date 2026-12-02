import crypto from 'node:crypto';

import {
  BadRequestException,
  type ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';

import {
  ALL_PERMISSIONS,
  type Permission,
  type RoleName,
  asOrganizationId,
  asUserId,
  resolvePermissionsForRoles,
} from '@nexus/shared';

import { AuditService } from '../audit/audit.service';
import { type AuditLogRecord, AuditStore, type CreateAuditLogInput } from '../audit/audit.store';

import { RequirePermission } from './decorators/require-permission.decorator';
import { PermissionsGuard } from './guards/permissions.guard';
import { PERMISSIONS_METADATA_KEY } from './rbac.constants';
import { UsersService } from './users.service';
import {
  type AssignUserRolesInput,
  type OrgUserRecord,
  type UserRolesSummary,
  UsersStore,
} from './users.store';

/**
 * In-memory AuditStore test double for isolated RBAC unit testing.
 */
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
    this.logs.unshift(entry);
    return entry;
  }

  async listAuditLogsScoped(
    organizationId: string,
    limit = 50
  ): Promise<readonly AuditLogRecord[]> {
    return this.logs.filter((log) => log.organizationId === organizationId).slice(0, limit);
  }
}

/**
 * In-memory UsersStore test double modeling multi-role org memberships.
 */
class InMemoryUsersStore extends UsersStore {
  readonly members = new Map<string, OrgUserRecord>();

  seedMember(record: {
    readonly organizationId: string;
    readonly id: string;
    readonly email: string;
    readonly roles: readonly RoleName[];
    readonly isOwner?: boolean | undefined;
  }): void {
    const roles = record.roles;
    const primaryRole = roles[0] ?? 'viewer';
    this.members.set(`${record.organizationId}:${record.id}`, {
      id: record.id,
      organizationId: record.organizationId,
      email: record.email,
      role: primaryRole,
      roles,
      permissions: resolvePermissionsForRoles(roles),
      isOwner: record.isOwner ?? false,
      createdAt: new Date(),
    });
  }

  async listOrganizationUsersScoped(organizationId: string): Promise<readonly OrgUserRecord[]> {
    return Array.from(this.members.values()).filter((m) => m.organizationId === organizationId);
  }

  async getUserRolesAndPermissionsScoped(
    organizationId: string,
    userId: string
  ): Promise<UserRolesSummary | undefined> {
    const member = this.members.get(`${organizationId}:${userId}`);
    if (member === undefined) {
      return undefined;
    }

    return {
      userId: member.id,
      organizationId: member.organizationId,
      roles: member.roles,
      permissions: resolvePermissionsForRoles(member.roles),
    };
  }

  async assignUserRolesScoped(input: AssignUserRolesInput): Promise<UserRolesSummary | undefined> {
    const key = `${input.organizationId}:${input.targetUserId}`;
    const existing = this.members.get(key);
    if (existing === undefined) {
      return undefined;
    }

    const deduped = Array.from(new Set(input.roles));
    const permissions = resolvePermissionsForRoles(deduped);
    const updated: OrgUserRecord = {
      ...existing,
      role: deduped[0] ?? existing.role,
      roles: deduped,
      permissions,
    };
    this.members.set(key, updated);

    return {
      userId: updated.id,
      organizationId: updated.organizationId,
      roles: updated.roles,
      permissions,
    };
  }
}

function createPermissionContext(
  request: Record<string, unknown>,
  requiredPermissions?: readonly Permission[]
): ExecutionContext {
  class ProbeController {
    handle(): void {
      // metadata carrier
    }
  }

  const descriptor = Object.getOwnPropertyDescriptor(ProbeController.prototype, 'handle');
  if (descriptor === undefined) {
    throw new Error('Expected ProbeController method descriptor');
  }

  if (requiredPermissions !== undefined) {
    RequirePermission(...requiredPermissions)(ProbeController.prototype, 'handle', descriptor);
  }

  const handlerRef = ProbeController.prototype.handle;
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getHandler: () => handlerRef,
    getClass: () => ProbeController,
  } as unknown as ExecutionContext;
}

describe('Phase 12 User Management, RBAC & Audit Logging unit tests', () => {
  const orgA = asOrganizationId('11111111-1111-4111-8111-111111111111');
  const orgB = asOrganizationId('22222222-2222-4222-8222-222222222222');
  const adminId = asUserId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  const viewerId = asUserId('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  const approverId = asUserId('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
  const devId = asUserId('dddddddd-dddd-4ddd-8ddd-dddddddddddd');

  function buildFixture(): {
    readonly usersStore: InMemoryUsersStore;
    readonly auditStore: InMemoryAuditStore;
    readonly usersService: UsersService;
    readonly auditService: AuditService;
    readonly guard: PermissionsGuard;
  } {
    const usersStore = new InMemoryUsersStore();
    const auditStore = new InMemoryAuditStore();

    usersStore.seedMember({
      organizationId: orgA,
      id: adminId,
      email: 'admin@nexus.dev',
      roles: ['admin'],
      isOwner: true,
    });
    usersStore.seedMember({
      organizationId: orgA,
      id: viewerId,
      email: 'viewer@nexus.dev',
      roles: ['viewer'],
    });
    usersStore.seedMember({
      organizationId: orgA,
      id: approverId,
      email: 'approver@nexus.dev',
      roles: ['approver'],
    });
    usersStore.seedMember({
      organizationId: orgB,
      id: devId,
      email: 'dev@orgb.dev',
      roles: ['developer'],
    });

    const usersService = new UsersService(usersStore);
    const auditService = new AuditService(auditStore);
    const guard = new PermissionsGuard(new Reflector(), usersService, auditService);
    return { usersStore, auditStore, usersService, auditService, guard };
  }

  it('should list org-scoped users, assign multiple roles, and enforce admin permission inheritance', async () => {
    const { usersService } = buildFixture();

    const orgAUsers = await usersService.listUsers(orgA);
    expect(orgAUsers).toHaveLength(3);
    expect(orgAUsers.some((u) => u.id === devId)).toBe(false);

    await expect(usersService.getUserRoles(orgA, 'not-a-uuid')).rejects.toBeInstanceOf(
      BadRequestException
    );
    await expect(usersService.getUserRoles(orgA, devId)).rejects.toBeInstanceOf(NotFoundException);

    const updatedRoles = await usersService.assignUserRoles(
      { userId: adminId, organizationId: orgA, email: 'admin@nexus.dev', role: 'admin' },
      viewerId,
      ['viewer', 'approver']
    );
    expect(updatedRoles.roles).toEqual(['viewer', 'approver']);

    const perms = await usersService.getUserPermissions(orgA, viewerId);
    expect(perms.permissions).toContain('executions:approve');
    expect(perms.permissions).toContain('agents:read');
    expect(perms.permissions).not.toContain('agents:write');

    const adminPerms = await usersService.getUserPermissions(orgA, adminId);
    expect(adminPerms.permissions).toEqual(ALL_PERMISSIONS);
  });

  it('should enforce @RequirePermission metadata, block viewer POST /agents, allow approver, and audit log failures', async () => {
    const { auditStore, guard } = buildFixture();

    const noMetaCtx = createPermissionContext({});
    expect(await guard.canActivate(noMetaCtx)).toBe(true);

    const unauthCtx = createPermissionContext({}, ['agents:write']);
    await expect(guard.canActivate(unauthCtx)).rejects.toBeInstanceOf(UnauthorizedException);

    // viewer cannot POST /agents (agents:write) -> 403 + audit log
    const viewerCtx = createPermissionContext(
      {
        method: 'POST',
        originalUrl: '/api/v1/agents',
        requestId: 'req-rbac-1',
        ip: '127.0.0.1',
        organizationId: orgA,
        user: { userId: viewerId, organizationId: orgA, email: 'viewer@nexus.dev', role: 'viewer' },
      },
      ['agents:write']
    );
    expect(Reflect.getMetadata(PERMISSIONS_METADATA_KEY, viewerCtx.getHandler())).toEqual([
      'agents:write',
    ]);
    await expect(guard.canActivate(viewerCtx)).rejects.toBeInstanceOf(ForbiddenException);

    expect(auditStore.logs).toHaveLength(1);
    expect(auditStore.logs[0]).toMatchObject({
      organizationId: orgA,
      actorUserId: viewerId,
      action: 'POST',
      resource: '/api/v1/agents',
      requiredPermission: 'agents:write',
      outcome: 'denied',
      requestId: 'req-rbac-1',
    });

    // approver can POST /executions/approve (executions:approve)
    const approverReq: Record<string, unknown> = {
      method: 'POST',
      originalUrl: '/api/v1/executions/approve',
      organizationId: orgA,
      user: {
        userId: approverId,
        organizationId: orgA,
        email: 'approver@nexus.dev',
        role: 'approver',
      },
    };
    expect(
      await guard.canActivate(createPermissionContext(approverReq, ['executions:approve']))
    ).toBe(true);

    // admin inherits all permissions
    const adminReq: Record<string, unknown> = {
      method: 'DELETE',
      originalUrl: '/api/v1/agents/123',
      organizationId: orgA,
      user: { userId: adminId, organizationId: orgA, email: 'admin@nexus.dev', role: 'admin' },
    };
    expect(
      await guard.canActivate(
        createPermissionContext(adminReq, ['agents:delete', 'settings:write'])
      )
    ).toBe(true);
  });
});
