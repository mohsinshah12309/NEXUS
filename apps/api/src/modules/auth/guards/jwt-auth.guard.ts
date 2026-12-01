/**
 * @nexus/api - JWT Authentication Guard
 * Phase 10: Validates Bearer access tokens and attaches AuthenticatedUser to the request
 */

import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { AuthenticatedUser } from '@nexus/shared';

import { AuthService } from '../auth.service';

interface RequestWithAuthHeaders {
  readonly headers?: Readonly<Record<string, string | string[] | undefined>>;
  user?: AuthenticatedUser;
  organizationId?: string;
}

function extractBearerToken(
  headers: Readonly<Record<string, string | string[] | undefined>> | undefined
): string | undefined {
  if (headers === undefined) {
    return undefined;
  }

  const rawHeader = headers['authorization'];
  const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof headerValue !== 'string') {
    return undefined;
  }

  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  const token = match?.[1]?.trim();
  return token !== undefined && token.length > 0 ? token : undefined;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithAuthHeaders>();
    const token = extractBearerToken(request.headers);

    if (token === undefined) {
      throw new UnauthorizedException('Missing or invalid Authorization Bearer token');
    }

    const user = await this.authService.verifyAccessToken(token);
    request.user = user;
    request.organizationId = user.organizationId;
    return true;
  }
}
