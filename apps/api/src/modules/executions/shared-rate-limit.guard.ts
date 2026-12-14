import { randomUUID } from 'node:crypto';

import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import {
  PostgresQuotaStore,
  QuotaExceededError,
  PostgresRateLimiter,
  type RateLimitDecision,
} from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
@Injectable()
export class SharedRateLimitGuard implements CanActivate {
  private quotas: PostgresQuotaStore | undefined;
  private limiter: PostgresRateLimiter | undefined;
  constructor(private readonly database: DatabaseService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      user?: { organizationId: string; userId: string };
      agentIdentity?: { organizationId: string; agentId: string };
    }>();
    const org = request.user?.organizationId ?? request.agentIdentity?.organizationId;
    const principal =
      request.user?.userId !== undefined
        ? 'user:' + request.user.userId
        : request.agentIdentity?.agentId !== undefined
          ? 'agent:' + request.agentIdentity.agentId
          : undefined;
    if (org === undefined || principal === undefined)
      throw new UnauthorizedException('Authenticated rate limit identity required');
    let result: RateLimitDecision;
    try {
      this.limiter ??= new PostgresRateLimiter(this.database.getClient().pool);
      result = await this.limiter.consume(org, principal);
    } catch {
      throw new ServiceUnavailableException('Shared rate limiter unavailable');
    }
    const response = context
      .switchToHttp()
      .getResponse<{ setHeader(name: string, value: string): void }>();
    response.setHeader('X-RateLimit-Limit', String(result.limit));
    response.setHeader('X-RateLimit-Remaining', String(result.remaining));
    response.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAtMs / 1000)));
    if (!result.allowed) {
      response.setHeader('Retry-After', String(result.retryAfterSeconds));
      throw new HttpException('Execution API rate limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
    }
    try {
      this.quotas ??= new PostgresQuotaStore(
        this.database.getClient().pool,
        () => JSON.parse(process.env['NEXUS_QUOTAS_JSON'] ?? '{}') as unknown
      );
      await this.quotas.reserve(org, 'request:' + randomUUID(), 'requests', 1);
    } catch (error) {
      if (error instanceof QuotaExceededError) {
        response.setHeader('Retry-After', '86400');
        throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      }
      throw new ServiceUnavailableException('Request quota service unavailable');
    }
    return true;
  }
}
