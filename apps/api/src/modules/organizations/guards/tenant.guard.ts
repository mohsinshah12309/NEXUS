/**
 * @nexus/api - Tenant Isolation Route Guard
 * Phase 11: Enforces cross-tenant access denial via @nexus/policy-engine on org-scoped routes
 */

import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { UUIDSchema } from '@nexus/contracts';
import { PolicyEngine } from '@nexus/policy-engine';
import type { AuthenticatedUser } from '@nexus/shared';

interface TenantGuardedRequest {
  readonly method?: string;
  readonly url?: string;
  readonly user?: AuthenticatedUser;
  readonly organizationId?: string;
  readonly params?: Readonly<Record<string, string | undefined>>;
}

@Injectable()
export class TenantGuard implements CanActivate {
  private readonly policyEngine = new PolicyEngine();

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<TenantGuardedRequest>();
    const actorOrgId = request.organizationId ?? request.user?.organizationId;

    if (actorOrgId === undefined || actorOrgId.trim().length === 0) {
      throw new UnauthorizedException('Tenant organization context required');
    }

    const targetOrgId = request.params?.['organizationId'] ?? request.params?.['id'];
    if (targetOrgId === undefined) {
      return true;
    }

    if (!UUIDSchema.safeParse(targetOrgId).success) {
      throw new BadRequestException('Organization identifier must be a valid UUID');
    }

    const decision = this.policyEngine.evaluateTenantAccess({
      actorOrganizationId: actorOrgId,
      targetOrganizationId: targetOrgId,
      action: request.method ?? 'UNKNOWN',
      resource: request.url ?? `/organizations/${targetOrgId}`,
      isMemberOfTargetOrg: true,
    });

    if (!decision.allowed) {
      throw new ForbiddenException(decision.reason);
    }

    return true;
  }
}
