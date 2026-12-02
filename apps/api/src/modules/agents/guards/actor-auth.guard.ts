/**
 * @nexus/api - Combined Actor Authentication Guard (User JWT or Agent Credential)
 * Phase 13: Authenticates short-lived agent credentials alongside user JWTs without inheriting admin/user roles
 */

import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { AgentIdentityContext, AuthenticatedUser } from '@nexus/shared';

import {
  ORG_ID_HEADER,
  type TenantContext,
} from '../../../common/middleware/tenant-context.middleware';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AgentsService } from '../agents.service';

interface ActorRequest {
  readonly headers?: Readonly<Record<string, string | string[] | undefined>>;
  user?: AuthenticatedUser;
  agentIdentity?: AgentIdentityContext;
  actorType?: 'user' | 'agent';
  organizationId?: string;
  tenantContext?: TenantContext;
}

function extractHeader(
  headers: Readonly<Record<string, string | string[] | undefined>> | undefined,
  headerName: string
): string | undefined {
  if (headers === undefined) {
    return undefined;
  }

  const raw = headers[headerName];
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate !== 'string') {
    return undefined;
  }
  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractBearerToken(
  headers: Readonly<Record<string, string | string[] | undefined>> | undefined
): string | undefined {
  const auth = extractHeader(headers, 'authorization');
  if (auth === undefined) {
    return undefined;
  }

  const match = /^Bearer\s+(.+)$/i.exec(auth);
  const token = match?.[1]?.trim();
  return token !== undefined && token.length > 0 ? token : undefined;
}

@Injectable()
export class ActorAuthGuard implements CanActivate {
  constructor(
    private readonly jwtAuthGuard: JwtAuthGuard,
    private readonly agentsService: AgentsService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ActorRequest>();
    const token = extractBearerToken(request.headers);
    if (token === undefined) {
      throw new UnauthorizedException('Missing or invalid Authorization Bearer token');
    }

    if (this.agentsService.isAgentTokenHint(token)) {
      const agentIdentity = await this.agentsService.verifyAgentCredential(token);
      const headerOrgId = extractHeader(request.headers, ORG_ID_HEADER);
      if (headerOrgId !== undefined && headerOrgId !== agentIdentity.organizationId) {
        throw new ForbiddenException(
          'Cross-tenant access denied: agent credentials are bound to a single organization'
        );
      }

      request.agentIdentity = agentIdentity;
      request.actorType = 'agent';
      request.organizationId = agentIdentity.organizationId;
      request.tenantContext = {
        organizationId: agentIdentity.organizationId,
        source: headerOrgId !== undefined ? 'header' : 'jwt',
        headerOrgId,
        jwtOrgId: agentIdentity.organizationId,
      };
      return true;
    }

    const userAllowed = await this.jwtAuthGuard.canActivate(context);
    if (userAllowed) {
      request.actorType = 'user';
    }
    return userAllowed;
  }
}
