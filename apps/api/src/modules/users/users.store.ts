/**
 * @nexus/api - Users & RBAC Persistence Abstraction
 * Phase 12: Role-based access control within organizations
 */

import type { Permission, RoleName } from '@nexus/shared';

export interface OrgUserRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly email: string;
  readonly role: RoleName;
  readonly roles: readonly RoleName[];
  readonly permissions: readonly Permission[];
  readonly isOwner: boolean;
  readonly createdAt: Date;
}

export interface UserRolesSummary {
  readonly userId: string;
  readonly organizationId: string;
  readonly roles: readonly RoleName[];
  readonly permissions: readonly Permission[];
}

export interface AssignUserRolesInput {
  readonly organizationId: string;
  readonly targetUserId: string;
  readonly assignedBy: string;
  readonly roles: readonly RoleName[];
}

export abstract class UsersStore {
  abstract listOrganizationUsersScoped(organizationId: string): Promise<readonly OrgUserRecord[]>;

  abstract getUserRolesAndPermissionsScoped(
    organizationId: string,
    userId: string
  ): Promise<UserRolesSummary | undefined>;

  abstract assignUserRolesScoped(
    input: AssignUserRolesInput
  ): Promise<UserRolesSummary | undefined>;
}
