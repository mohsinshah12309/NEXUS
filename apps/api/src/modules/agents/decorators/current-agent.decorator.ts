/**
 * @nexus/api - CurrentAgent Parameter Decorator
 * Phase 13: Extract authenticated AgentIdentityContext from request
 */

import { type ExecutionContext, createParamDecorator } from '@nestjs/common';

import type { AgentIdentityContext } from '@nexus/shared';

export interface AgentAuthenticatedRequest {
  readonly agentIdentity?: AgentIdentityContext;
}

export const CurrentAgent = createParamDecorator(
  (
    field: keyof AgentIdentityContext | undefined,
    ctx: ExecutionContext
  ): AgentIdentityContext | AgentIdentityContext[keyof AgentIdentityContext] | undefined => {
    const request = ctx.switchToHttp().getRequest<AgentAuthenticatedRequest>();
    const agent = request.agentIdentity;
    if (agent === undefined) {
      return undefined;
    }
    return field === undefined ? agent : agent[field];
  }
);
