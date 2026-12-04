/**
 * @nexus/api - Per-Organization Rate Limit Guard (Execution Explorer: 100 req/min/org)
 * Phase 38: Execution Explorer API
 */

import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

interface WindowCounter {
  readonly count: number;
  readonly resetAtMs: number;
}

export const EXECUTION_EXPLORER_RATE_LIMIT = 100;
export const EXECUTION_EXPLORER_WINDOW_MS = 60_000;

@Injectable()
export class OrgRateLimitGuard implements CanActivate {
  private readonly windows = new Map<string, WindowCounter>();

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      readonly user?: { readonly organizationId?: string | undefined } | undefined;
      readonly agent?: { readonly organizationId?: string | undefined } | undefined;
      readonly headers?: Readonly<Record<string, string | string[] | undefined>> | undefined;
    }>();
    const res = context.switchToHttp().getResponse<{
      setHeader?: ((name: string, value: string) => void) | undefined;
    }>();

    const headerOrg = req.headers?.['x-org-id'];
    const rawOrg =
      req.user?.organizationId ??
      req.agent?.organizationId ??
      (Array.isArray(headerOrg) ? headerOrg[0] : headerOrg) ??
      'anonymous';

    const limit = EXECUTION_EXPLORER_RATE_LIMIT;
    const now = Date.now();
    const current = this.windows.get(rawOrg);

    let nextCount = 1;
    let resetAtMs = now + EXECUTION_EXPLORER_WINDOW_MS;

    if (current !== undefined && current.resetAtMs > now) {
      nextCount = current.count + 1;
      resetAtMs = current.resetAtMs;
    }

    this.windows.set(rawOrg, { count: nextCount, resetAtMs });
    const remaining = Math.max(0, limit - nextCount);

    res.setHeader?.('X-RateLimit-Limit', String(limit));
    res.setHeader?.('X-RateLimit-Remaining', String(remaining));
    res.setHeader?.('X-RateLimit-Reset', String(Math.ceil(resetAtMs / 1000)));

    if (nextCount > limit) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Organization rate limit exceeded (${limit} requests per minute per org)`,
          error: 'Too Many Requests',
        },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }

    return true;
  }

  resetAll(): void {
    this.windows.clear();
  }
}
