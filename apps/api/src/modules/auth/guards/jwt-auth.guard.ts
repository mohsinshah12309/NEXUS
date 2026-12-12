/**
 * @nexus/api - JWT Authentication Guard
 * Phase 10 & 11: Validates Bearer access tokens, X-Org-Id tenant context, and org membership
 */

import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { UUIDSchema } from '@nexus/contracts';
import { PolicyEngine } from '@nexus/policy-engine';
import { type Permission, type AuthenticatedUser, asOrganizationId } from '@nexus/shared';

import {
  ORG_ID_HEADER,
  type TenantContext,
} from '../../../common/middleware/tenant-context.middleware';
import { PERMISSIONS_METADATA_KEY } from '../../users/rbac.constants';
import { ApiKeysService } from '../api-keys.service';
import { AuthService } from '../auth.service';
import { OidcBrowserService, OIDC_SESSION_COOKIE, oidcCookieValue } from '../oidc-browser.service';

interface RequestWithAuthHeaders {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string | string[] | undefined>>;
  user?: AuthenticatedUser;
  organizationId?: string;
  tenantContext?: TenantContext;
}

function extractHeaderValue(
  headers: Readonly<Record<string, string | string[] | undefined>> | undefined,
  headerName: string
): string | undefined {
  if (headers === undefined) {
    return undefined;
  }

  const rawHeader = headers[headerName];
  const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof headerValue !== 'string') {
    return undefined;
  }

  const trimmed = headerValue.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractBearerToken(
  headers: Readonly<Record<string, string | string[] | undefined>> | undefined
): string | undefined {
  const headerValue = extractHeaderValue(headers, 'authorization');
  if (headerValue === undefined) {
    return undefined;
  }

  const match = /^Bearer\s+(.+)$/i.exec(headerValue);
  const token = match?.[1]?.trim();
  return token !== undefined && token.length > 0 ? token : undefined;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly policyEngine = new PolicyEngine();

  constructor(
    private readonly authService: AuthService,
    @Optional() private readonly oidc?: OidcBrowserService,
    @Optional() private readonly apiKeys?: ApiKeysService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithAuthHeaders>();
    const token = extractBearerToken(request.headers);

    const cookie = oidcCookieValue(
      extractHeaderValue(request.headers, 'cookie'),
      OIDC_SESSION_COOKIE
    );
    let user: AuthenticatedUser;
    if (token?.startsWith('nexus_live_') === true) {
      if (this.apiKeys === undefined) throw new UnauthorizedException('API keys unavailable');
      const required = new Reflector().getAllAndOverride<readonly Permission[] | undefined>(
        PERMISSIONS_METADATA_KEY,
        [context.getHandler(), context.getClass()]
      );
      user = await this.apiKeys.authenticate(
        token,
        required,
        extractHeaderValue(request.headers, ORG_ID_HEADER)
      );
    } else if (token !== undefined) {
      user = await this.authService.verifyAccessToken(token);
    } else {
      if (
        cookie === undefined ||
        this.oidc === undefined ||
        extractHeaderValue(request.headers, 'authorization') !== undefined
      ) {
        throw new UnauthorizedException('Missing or invalid authentication');
      }
      user = await this.oidc.authenticate(
        cookie,
        request.method ?? 'UNKNOWN',
        extractHeaderValue(request.headers, 'origin')
      );
    }
    const headerOrgId = extractHeaderValue(request.headers, ORG_ID_HEADER);

    if (headerOrgId !== undefined) {
      if (!UUIDSchema.safeParse(headerOrgId).success) {
        throw new BadRequestException('Invalid X-Org-Id header: must be a valid UUID');
      }

      if (headerOrgId !== user.organizationId && token === undefined)
        throw new ForbiddenException('OIDC session is bound to its organization');
      if (headerOrgId !== user.organizationId) {
        const membership = await this.authService.resolveOrganizationMembership(
          user.userId,
          headerOrgId
        );

        const decision = this.policyEngine.evaluateTenantAccess({
          actorOrganizationId: headerOrgId,
          targetOrganizationId: headerOrgId,
          action: 'SWITCH_ORG',
          resource: 'X-Org-Id',
          isMemberOfTargetOrg: membership !== undefined,
        });

        if (!decision.allowed || membership === undefined) {
          throw new ForbiddenException(
            decision.allowed ? 'Cross-tenant access denied' : decision.reason
          );
        }

        request.user = {
          ...user,
          organizationId: asOrganizationId(headerOrgId),
          role: membership.role,
        };
        request.organizationId = headerOrgId;
        request.tenantContext = {
          organizationId: headerOrgId,
          source: 'header',
          headerOrgId,
          jwtOrgId: user.organizationId,
        };
        return true;
      }
    }

    request.user = user;
    request.organizationId = user.organizationId;
    request.tenantContext = {
      organizationId: user.organizationId,
      source: headerOrgId !== undefined ? 'header' : 'jwt',
      headerOrgId,
      jwtOrgId: user.organizationId,
    };
    return true;
  }
}
