/**
 * @nexus/shared - Identity, Multi-Tenancy & RBAC Types
 * Phase 6: Shared TypeScript Types Package
 */

import type {
  OrganizationId,
  OrganizationInviteId,
  OrganizationMembershipId,
  PermissionId,
  RefreshTokenId,
  RoleId,
  UserId,
} from './common';

export type OrganizationPlan = 'free' | 'starter' | 'professional' | 'enterprise';

export interface OrganizationSettings {
  readonly monthlyBudgetUsd?: number | undefined;
  readonly retentionDays?: number | undefined;
  readonly allowedRegions?: readonly string[] | undefined;
  readonly webhookSecret?: string | undefined;
  readonly idempotencyTtlSeconds?: number | undefined;
}

export type RoleName = 'admin' | 'developer' | 'viewer' | 'approver';

export type Permission =
  | 'agents:read'
  | 'agents:write'
  | 'agents:delete'
  | 'executions:read'
  | 'executions:write'
  | 'executions:approve'
  | 'workflows:read'
  | 'workflows:write'
  | 'evaluations:run'
  | 'settings:write';

export interface Organization {
  readonly id: OrganizationId;
  readonly name: string;
  readonly slug: string;
  readonly plan: OrganizationPlan;
  readonly settings?: OrganizationSettings | undefined;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface OrganizationMember {
  readonly id: OrganizationMembershipId;
  readonly organizationId: OrganizationId;
  readonly userId: UserId;
  readonly role: RoleName;
  readonly isOwner: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type InviteStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface OrganizationInvite {
  readonly id: OrganizationInviteId;
  readonly organizationId: OrganizationId;
  readonly email: string;
  readonly role: RoleName;
  readonly invitedBy: UserId;
  readonly status: InviteStatus;
  readonly expiresAt: Date;
  readonly acceptedAt?: Date | undefined;
  readonly createdAt: Date;
}

export interface User {
  readonly id: UserId;
  readonly organizationId: OrganizationId;
  readonly email: string;
  readonly role: RoleName;
  readonly createdAt: Date;
  readonly updatedAt?: Date;
  readonly deletedAt?: Date;
}

export interface Role {
  readonly id: RoleId;
  readonly organizationId: OrganizationId;
  readonly name: RoleName | string;
  readonly permissions: readonly Permission[];
  readonly isSystem: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface PermissionEntity {
  readonly id: PermissionId;
  readonly key: Permission;
  readonly description: string;
  readonly createdAt: Date;
}

export interface AuthenticatedUser {
  readonly userId: UserId;
  readonly organizationId: OrganizationId;
  readonly email: string;
  readonly role: RoleName;
  readonly roles?: readonly RoleName[] | undefined;
}

export type JwtTokenType = 'access' | 'refresh';

export interface AuthTokenPayload {
  readonly sub: UserId;
  readonly orgId: OrganizationId;
  readonly email: string;
  readonly role: RoleName;
  readonly type: JwtTokenType;
  readonly jti: string;
  readonly familyId?: string;
}

export interface RefreshTokenRecord {
  readonly id: RefreshTokenId;
  readonly userId: UserId;
  readonly organizationId: OrganizationId;
  readonly tokenFamily: string;
  readonly tokenHash: string;
  readonly expiresAt: Date;
  readonly revokedAt?: Date;
  readonly replacedByTokenId?: RefreshTokenId;
  readonly createdAt: Date;
}

export const ALL_ROLE_NAMES: readonly RoleName[] = ['admin', 'developer', 'approver', 'viewer'];

export const ALL_PERMISSIONS: readonly Permission[] = [
  'agents:read',
  'agents:write',
  'agents:delete',
  'executions:read',
  'executions:write',
  'executions:approve',
  'workflows:read',
  'workflows:write',
  'evaluations:run',
  'settings:write',
];

export const PERMISSION_DESCRIPTIONS: Readonly<Record<Permission, string>> = {
  'agents:read': 'Read agent definitions, versions, and scorecards',
  'agents:write': 'Create and update draft agent definitions',
  'agents:delete': 'Soft-delete agents within an organization',
  'executions:read': 'Inspect workflow execution status and traces',
  'executions:write': 'Start or cancel agent workflow executions',
  'executions:approve': 'Approve or reject high-risk execution requests',
  'workflows:read': 'Read workflow DAG definitions and versions',
  'workflows:write': 'Create and update workflow definitions',
  'evaluations:run': 'Execute offline and CI evaluation suites',
  'settings:write': 'Modify organization settings, roles, and security policies',
};

export const ROLE_DEFAULT_PERMISSIONS: Readonly<Record<RoleName, readonly Permission[]>> = {
  admin: ALL_PERMISSIONS,
  developer: [
    'agents:read',
    'agents:write',
    'executions:read',
    'executions:write',
    'workflows:read',
    'workflows:write',
    'evaluations:run',
  ],
  approver: ['agents:read', 'executions:read', 'executions:approve', 'workflows:read'],
  viewer: ['agents:read', 'executions:read', 'workflows:read'],
};

/**
 * Resolve effective permissions across one or more roles.
 * Admin role inherits every permission in ALL_PERMISSIONS.
 */
export function resolvePermissionsForRoles(
  roles: readonly (RoleName | string)[],
  rolePermissionsMap?: ReadonlyMap<string, readonly Permission[]>
): readonly Permission[] {
  if (roles.includes('admin')) {
    return [...ALL_PERMISSIONS];
  }

  const effective = new Set<Permission>();
  for (const roleName of roles) {
    const custom = rolePermissionsMap?.get(roleName);
    const assigned =
      custom ??
      (roleName in ROLE_DEFAULT_PERMISSIONS ? ROLE_DEFAULT_PERMISSIONS[roleName as RoleName] : []);

    for (const permission of assigned) {
      effective.add(permission);
    }
  }

  return ALL_PERMISSIONS.filter((permission) => effective.has(permission));
}
