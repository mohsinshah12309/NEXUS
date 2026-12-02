/**
 * @nexus/api - Users & RBAC Service
 * Phase 12: Role assignment, multi-role resolution, and admin permission inheritance
 */

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import {
  type OrgUserResponseDTO,
  type UserPermissionsResponseDTO,
  type UserRolesResponseDTO,
  UUIDSchema,
} from '@nexus/contracts';
import type { AuthenticatedUser, RoleName } from '@nexus/shared';

import { type OrgUserRecord, UsersStore } from './users.store';

function validateUuidOrThrow(value: string, label: string): string {
  const parsed = UUIDSchema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException(`${label} must be a valid UUID`);
  }
  return parsed.data;
}

function toOrgUserResponse(record: OrgUserRecord): OrgUserResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    email: record.email,
    role: record.role,
    roles: [...record.roles],
    permissions: [...record.permissions],
    isOwner: record.isOwner,
    createdAt: record.createdAt.toISOString(),
  };
}

@Injectable()
export class UsersService {
  constructor(private readonly usersStore: UsersStore) {}

  async listUsers(organizationId: string): Promise<readonly OrgUserResponseDTO[]> {
    const usersList = await this.usersStore.listOrganizationUsersScoped(organizationId);
    return usersList.map(toOrgUserResponse);
  }

  async getUserRoles(organizationId: string, userId: string): Promise<UserRolesResponseDTO> {
    const validUserId = validateUuidOrThrow(userId, 'User identifier');
    const summary = await this.usersStore.getUserRolesAndPermissionsScoped(
      organizationId,
      validUserId
    );
    if (summary === undefined) {
      throw new NotFoundException(`User "${validUserId}" not found in active organization`);
    }

    return {
      userId: summary.userId,
      organizationId: summary.organizationId,
      roles: [...summary.roles],
    };
  }

  async getUserPermissions(
    organizationId: string,
    userId: string
  ): Promise<UserPermissionsResponseDTO> {
    const validUserId = validateUuidOrThrow(userId, 'User identifier');
    const summary = await this.usersStore.getUserRolesAndPermissionsScoped(
      organizationId,
      validUserId
    );
    if (summary === undefined) {
      throw new NotFoundException(`User "${validUserId}" not found in active organization`);
    }

    return {
      userId: summary.userId,
      organizationId: summary.organizationId,
      roles: [...summary.roles],
      permissions: [...summary.permissions],
    };
  }

  async assignUserRoles(
    actor: AuthenticatedUser,
    targetUserId: string,
    roles: readonly RoleName[]
  ): Promise<UserRolesResponseDTO> {
    const validUserId = validateUuidOrThrow(targetUserId, 'User identifier');
    const updated = await this.usersStore.assignUserRolesScoped({
      organizationId: actor.organizationId,
      targetUserId: validUserId,
      assignedBy: actor.userId,
      roles,
    });

    if (updated === undefined) {
      throw new NotFoundException(`User "${validUserId}" not found in active organization`);
    }

    return {
      userId: updated.userId,
      organizationId: updated.organizationId,
      roles: [...updated.roles],
    };
  }
}
