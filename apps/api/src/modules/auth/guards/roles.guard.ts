/**
 * @nexus/api - Role-Based Authorization Guard
 * Phase 10: Enforces @Roles(...) metadata on authenticated requests
 */

import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { AuthenticatedUser, RoleName } from '@nexus/shared';

import { ROLES_METADATA_KEY } from '../auth.constants';

interface RequestWithUser {
  readonly user?: AuthenticatedUser;
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<readonly RoleName[] | undefined>(
      ROLES_METADATA_KEY,
      [context.getHandler(), context.getClass()]
    );

    if (requiredRoles === undefined || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = request.user;
    if (user === undefined) {
      throw new UnauthorizedException('Authentication required');
    }

    const effectiveRoles: readonly RoleName[] =
      user.roles !== undefined && user.roles.length > 0 ? user.roles : [user.role];

    if (!requiredRoles.some((required) => effectiveRoles.includes(required))) {
      throw new ForbiddenException(
        `Role "${user.role}" does not have permission to access this resource`
      );
    }

    return true;
  }
}
