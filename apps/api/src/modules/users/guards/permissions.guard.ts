/**
 * @nexus/api - Fine-Grained Permission Guard
 * Phase 12: Enforces @RequirePermission(...) metadata, admin inheritance, and audit logging on failures
 */

import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { type AuthenticatedUser, type Permission } from '@nexus/shared';

import { AuditService } from '../../audit/audit.service';
import { PERMISSIONS_METADATA_KEY } from '../rbac.constants';
import { UsersService } from '../users.service';

interface PermissionGuardedRequest {
  readonly method?: string;
  readonly url?: string;
  readonly originalUrl?: string;
  readonly requestId?: string;
  readonly ip?: string;
  readonly organizationId?: string;
  user?: AuthenticatedUser;
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly usersService: UsersService,
    private readonly auditService: AuditService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions = this.reflector.getAllAndOverride<readonly Permission[] | undefined>(
      PERMISSIONS_METADATA_KEY,
      [context.getHandler(), context.getClass()]
    );

    if (requiredPermissions === undefined || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<PermissionGuardedRequest>();
    const user = request.user;
    if (user === undefined) {
      throw new UnauthorizedException('Authentication required');
    }

    const organizationId = request.organizationId ?? user.organizationId;
    const action = request.method ?? 'UNKNOWN';
    const resource = request.originalUrl ?? request.url ?? 'unknown';

    let grantedPermissions: readonly Permission[];
    try {
      const resolved = await this.usersService.getUserPermissions(organizationId, user.userId);
      request.user = {
        ...user,
        roles: resolved.roles,
      };
      grantedPermissions = resolved.permissions;
    } catch (error: unknown) {
      if (error instanceof NotFoundException) {
        const firstRequired = requiredPermissions[0];
        if (firstRequired !== undefined) {
          await this.auditService.recordPermissionDenied({
            organizationId,
            actorUserId: user.userId,
            actorEmail: user.email,
            action,
            resource,
            requiredPermission: firstRequired,
            reason: `Permission denied: actor is not an active member of organization "${organizationId}"`,
            requestId: request.requestId,
            ipAddress: request.ip,
          });
        }
        throw new ForbiddenException('Actor is not an active member of the target organization');
      }
      throw error;
    }

    const grantedSet = new Set<Permission>(grantedPermissions);
    const missing = requiredPermissions.filter((perm) => !grantedSet.has(perm));

    if (missing.length > 0) {
      const primaryMissing = missing[0] ?? requiredPermissions[0];
      const reason = `Missing required permission(s): ${missing.join(', ')}`;
      if (primaryMissing !== undefined) {
        await this.auditService.recordPermissionDenied({
          organizationId,
          actorUserId: user.userId,
          actorEmail: user.email,
          action,
          resource,
          requiredPermission: primaryMissing,
          reason,
          requestId: request.requestId,
          ipAddress: request.ip,
        });
      }
      throw new ForbiddenException(reason);
    }

    return true;
  }
}
