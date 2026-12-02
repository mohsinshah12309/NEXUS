/**
 * @nexus/api - PostgreSQL Users & RBAC Store (Drizzle ORM)
 * Phase 12: Tenant-scoped user listing, M:N role-permissions, and multi-role assignments
 */

import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';

import {
  ALL_PERMISSIONS,
  ALL_ROLE_NAMES,
  type NexusPgDatabase,
  PERMISSION_DESCRIPTIONS,
  type Permission,
  ROLE_DEFAULT_PERMISSIONS,
  type RoleName,
  organizationMembers,
  permissions,
  resolvePermissionsForRoles,
  rolePermissions,
  roles,
  userRoles,
  users,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type AssignUserRolesInput,
  type OrgUserRecord,
  type UserRolesSummary,
  UsersStore,
} from './users.store';

type DrizzleExecutor = Pick<NexusPgDatabase, 'select' | 'insert' | 'update' | 'delete'>;

const ROLE_PRIORITY: readonly RoleName[] = ['admin', 'developer', 'approver', 'viewer'];

function isRoleName(value: string): value is RoleName {
  return ALL_ROLE_NAMES.includes(value as RoleName);
}

function selectPrimaryRole(assignedRoles: readonly RoleName[]): RoleName {
  for (const preferred of ROLE_PRIORITY) {
    if (assignedRoles.includes(preferred)) {
      return preferred;
    }
  }
  return assignedRoles[0] ?? 'viewer';
}

function uniqueOrderedRoles(rawRoles: readonly RoleName[]): readonly RoleName[] {
  const seen = new Set<RoleName>();
  const ordered: RoleName[] = [];
  for (const role of rawRoles) {
    if (!seen.has(role)) {
      seen.add(role);
      ordered.push(role);
    }
  }
  return ordered;
}

@Injectable()
export class PostgresUsersStore extends TenantScopedPgRepository implements UsersStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  private async ensureOrgRbacSeeded(
    executor: DrizzleExecutor,
    organizationId: string
  ): Promise<ReadonlyMap<RoleName, string>> {
    await executor
      .insert(permissions)
      .values(
        ALL_PERMISSIONS.map((key) => ({
          key,
          description: PERMISSION_DESCRIPTIONS[key],
        }))
      )
      .onConflictDoNothing();

    const permissionRows = await executor
      .select({ id: permissions.id, key: permissions.key })
      .from(permissions);
    const permissionIdByKey = new Map<Permission, string>();
    for (const row of permissionRows) {
      permissionIdByKey.set(row.key, row.id);
    }

    await executor
      .insert(roles)
      .values(
        ALL_ROLE_NAMES.map((name) => ({
          organizationId,
          name,
          permissions: [...ROLE_DEFAULT_PERMISSIONS[name]],
          isSystem: true,
        }))
      )
      .onConflictDoNothing();

    const orgRoleRows = await executor
      .select({ id: roles.id, name: roles.name })
      .from(roles)
      .where(this.scopeWhere(roles.organizationId, organizationId));

    const roleIdByName = new Map<RoleName, string>();
    const rolePermPairs: Array<{
      readonly organizationId: string;
      readonly roleId: string;
      readonly permissionId: string;
    }> = [];

    for (const roleRow of orgRoleRows) {
      if (!isRoleName(roleRow.name)) {
        continue;
      }
      roleIdByName.set(roleRow.name, roleRow.id);
      for (const permKey of ROLE_DEFAULT_PERMISSIONS[roleRow.name]) {
        const permissionId = permissionIdByKey.get(permKey);
        if (permissionId !== undefined) {
          rolePermPairs.push({
            organizationId,
            roleId: roleRow.id,
            permissionId,
          });
        }
      }
    }

    if (rolePermPairs.length > 0) {
      await executor.insert(rolePermissions).values(rolePermPairs).onConflictDoNothing();
    }

    return roleIdByName;
  }

  private async loadExplicitRolePermissionsMap(
    organizationId: string
  ): Promise<ReadonlyMap<string, readonly Permission[]>> {
    const db = this.databaseService.getDb();
    const rows = await db
      .select({
        roleName: roles.name,
        permissionKey: permissions.key,
      })
      .from(rolePermissions)
      .innerJoin(roles, eq(rolePermissions.roleId, roles.id))
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(this.scopeWhere(rolePermissions.organizationId, organizationId));

    const grouped = new Map<string, Permission[]>();
    for (const row of rows) {
      const existing = grouped.get(row.roleName) ?? [];
      existing.push(row.permissionKey);
      grouped.set(row.roleName, existing);
    }
    return grouped;
  }

  async listOrganizationUsersScoped(organizationId: string): Promise<readonly OrgUserRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const [memberRows, assignedRows, explicitRolePermMap] = await Promise.all([
      db
        .select({
          organizationId: organizationMembers.organizationId,
          userId: organizationMembers.userId,
          email: users.email,
          role: organizationMembers.role,
          isOwner: organizationMembers.isOwner,
          createdAt: organizationMembers.createdAt,
        })
        .from(organizationMembers)
        .innerJoin(users, eq(organizationMembers.userId, users.id))
        .where(
          this.scopeWhere(organizationMembers.organizationId, scopedOrgId, isNull(users.deletedAt))
        ),
      db
        .select({
          userId: userRoles.userId,
          roleName: roles.name,
        })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(this.scopeWhere(userRoles.organizationId, scopedOrgId)),
      this.loadExplicitRolePermissionsMap(scopedOrgId),
    ]);

    const rolesByUser = new Map<string, RoleName[]>();
    for (const row of assignedRows) {
      if (!isRoleName(row.roleName)) {
        continue;
      }
      const list = rolesByUser.get(row.userId) ?? [];
      if (!list.includes(row.roleName)) {
        list.push(row.roleName);
      }
      rolesByUser.set(row.userId, list);
    }

    return memberRows.map((member) => {
      this.assertRecordBelongsToOrg(scopedOrgId, member, 'LIST_USERS', 'organization_members');
      const assigned = rolesByUser.get(member.userId);
      const effectiveRoles =
        assigned !== undefined && assigned.length > 0 ? assigned : [member.role];
      const primaryRole = selectPrimaryRole(effectiveRoles);

      return {
        id: member.userId,
        organizationId: member.organizationId,
        email: member.email,
        role: primaryRole,
        roles: effectiveRoles,
        permissions: resolvePermissionsForRoles(effectiveRoles, explicitRolePermMap),
        isOwner: member.isOwner,
        createdAt: member.createdAt,
      };
    });
  }

  async getUserRolesAndPermissionsScoped(
    organizationId: string,
    userId: string
  ): Promise<UserRolesSummary | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const [memberRows, assignedRows, explicitRolePermMap] = await Promise.all([
      db
        .select({
          organizationId: organizationMembers.organizationId,
          userId: organizationMembers.userId,
          role: organizationMembers.role,
        })
        .from(organizationMembers)
        .innerJoin(users, eq(organizationMembers.userId, users.id))
        .where(
          this.scopeWhere(
            organizationMembers.organizationId,
            scopedOrgId,
            eq(organizationMembers.userId, userId),
            isNull(users.deletedAt)
          )
        )
        .limit(1),
      db
        .select({
          roleName: roles.name,
        })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(
          this.scopeWhere(userRoles.organizationId, scopedOrgId, eq(userRoles.userId, userId))
        ),
      this.loadExplicitRolePermissionsMap(scopedOrgId),
    ]);

    const membership = memberRows[0];
    if (membership === undefined) {
      return undefined;
    }

    const assignedRoles: RoleName[] = [];
    for (const row of assignedRows) {
      if (isRoleName(row.roleName) && !assignedRoles.includes(row.roleName)) {
        assignedRoles.push(row.roleName);
      }
    }

    const effectiveRoles = assignedRoles.length > 0 ? assignedRoles : [membership.role];

    return {
      userId: membership.userId,
      organizationId: membership.organizationId,
      roles: effectiveRoles,
      permissions: resolvePermissionsForRoles(effectiveRoles, explicitRolePermMap),
    };
  }

  async assignUserRolesScoped(input: AssignUserRolesInput): Promise<UserRolesSummary | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);
    const orderedRoles = uniqueOrderedRoles(input.roles);

    return db.transaction(async (tx) => {
      const existingMember = await tx
        .select({
          id: organizationMembers.id,
          organizationId: organizationMembers.organizationId,
          userId: organizationMembers.userId,
        })
        .from(organizationMembers)
        .innerJoin(users, eq(organizationMembers.userId, users.id))
        .where(
          this.scopeWhere(
            organizationMembers.organizationId,
            scopedOrgId,
            eq(organizationMembers.userId, input.targetUserId),
            isNull(users.deletedAt)
          )
        )
        .limit(1);

      if (existingMember[0] === undefined) {
        return undefined;
      }

      const roleIdByName = await this.ensureOrgRbacSeeded(tx, scopedOrgId);

      await tx
        .delete(userRoles)
        .where(
          and(eq(userRoles.organizationId, scopedOrgId), eq(userRoles.userId, input.targetUserId))
        );

      const inserts: Array<{
        readonly organizationId: string;
        readonly userId: string;
        readonly roleId: string;
        readonly assignedBy: string;
      }> = [];

      for (const roleName of orderedRoles) {
        const roleId = roleIdByName.get(roleName);
        if (roleId !== undefined) {
          inserts.push({
            organizationId: scopedOrgId,
            userId: input.targetUserId,
            roleId,
            assignedBy: input.assignedBy,
          });
        }
      }

      if (inserts.length > 0) {
        await tx.insert(userRoles).values(inserts);
      }

      const primaryRole = selectPrimaryRole(orderedRoles);
      await tx
        .update(organizationMembers)
        .set({ role: primaryRole, updatedAt: new Date() })
        .where(
          and(
            eq(organizationMembers.organizationId, scopedOrgId),
            eq(organizationMembers.userId, input.targetUserId)
          )
        );

      await tx
        .update(users)
        .set({ role: primaryRole, updatedAt: new Date() })
        .where(and(eq(users.organizationId, scopedOrgId), eq(users.id, input.targetUserId)));

      return {
        userId: input.targetUserId,
        organizationId: scopedOrgId,
        roles: orderedRoles,
        permissions: resolvePermissionsForRoles(orderedRoles),
      };
    });
  }
}
