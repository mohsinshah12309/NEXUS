/**
 * @nexus/api - CurrentUser Parameter Decorator
 * Phase 10: Extract authenticated user or specific property from request context
 */

import { type ExecutionContext, createParamDecorator } from '@nestjs/common';

import type { AuthenticatedUser } from '@nexus/shared';

export interface AuthenticatedRequest {
  readonly user?: AuthenticatedUser;
}

export const CurrentUser = createParamDecorator(
  (
    field: keyof AuthenticatedUser | undefined,
    ctx: ExecutionContext
  ): AuthenticatedUser | AuthenticatedUser[keyof AuthenticatedUser] | undefined => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (user === undefined) {
      return undefined;
    }

    return field === undefined ? user : user[field];
  }
);
