/**
 * @nexus/shared - Identity, Multi-Tenancy & RBAC Types
 * Phase 6: Shared TypeScript Types Package
 */

import type {
  OrganizationId,
  OrganizationInviteId,
  OrganizationMembershipId,
  RefreshTokenId,
  RoleId,
  UserId,
} from './common';

export type OrganizationPlan = 'free' | 'starter' | 'professional' | 'enterprise';

export interface OrganizationSettings {
  readonly monthlyBudgetUsd?: number | undefined;
  readonly retentionDays?: number | undefined;
  readonly allowedRegions?: readonly string[] | undefined;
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

export interface AuthenticatedUser {
  readonly userId: UserId;
  readonly organizationId: OrganizationId;
  readonly email: string;
  readonly role: RoleName;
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

export const ROLE_DEFAULT_PERMISSIONS: Readonly<Record<RoleName, readonly Permission[]>> = {
  admin: [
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
  ],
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
