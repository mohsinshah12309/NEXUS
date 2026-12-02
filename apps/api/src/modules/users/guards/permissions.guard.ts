/**
 * @nexus/api - Fine-Grained Permission Guard
 * Phase 12 & Phase 13: Enforces @RequirePermission(...) for users (with admin inheritance)
 * and least-privilege agent credentials (never inheriting admin/parent permissions).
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

import { PolicyEngine } from '@nexus/policy-engine';
import { type AgentIdentityContext, type AuthenticatedUser, type Permission } from '@nexus/shared';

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
  readonly agentIdentity?: AgentIdentityContext;
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  private readonly policyEngine = new PolicyEngine();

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
    const action = request.method ?? 'UNKNOWN';
    const resource = request.originalUrl ?? request.url ?? 'unknown';

    // Agent credentials never inherit user or admin permissions.
    if (request.agentIdentity !== undefined) {
      const agent = request.agentIdentity;
      const scopeValidity = this.policyEngine.assertValidAgentScopes(agent.scopes);
      if (!scopeValidity.allowed) {
        const primary = requiredPermissions[0];
        if (primary !== undefined) {
          await this.auditService.recordPermissionDenied({
            organizationId: agent.organizationId,
            actorUserId: null,
            actorEmail: `agent:${agent.agentId}`,
            action,
            resource,
            requiredPermission: primary,
            reason: scopeValidity.reason,
            requestId: request.requestId,
            ipAddress: request.ip,
          });
        }
        throw new ForbiddenException(scopeValidity.reason);
      }

      const agentScopes = new Set<string>(agent.scopes);
      const missingAgentPerms = requiredPermissions.filter((perm) => !agentScopes.has(perm));
      if (missingAgentPerms.length > 0) {
        const primaryMissing = missingAgentPerms[0] ?? requiredPermissions[0];
        const reason = `Agent "${agent.agentId}" lacks required permission(s): ${missingAgentPerms.join(', ')}`;
        if (primaryMissing !== undefined) {
          await this.auditService.recordPermissionDenied({
            organizationId: agent.organizationId,
            actorUserId: null,
            actorEmail: `agent:${agent.agentId}`,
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

    const user = request.user;
    if (user === undefined) {
      throw new UnauthorizedException('Authentication required');
    }

    const organizationId = request.organizationId ?? user.organizationId;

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
