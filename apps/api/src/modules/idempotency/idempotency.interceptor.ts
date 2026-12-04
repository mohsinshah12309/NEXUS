/**
 * @nexus/api - Idempotency NestJS Interceptor & Decorator
 * Phase 29: Enforces Idempotency-Key deduplication on HTTP endpoints
 */

import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  Optional,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Observable, from, lastValueFrom } from 'rxjs';

import { IDEMPOTENCY_KEY_HEADER } from '@nexus/shared';

import { OrganizationsStore } from '../organizations/organizations.store';

import { IdempotencyService } from './idempotency.service';

export const IDEMPOTENT_ROUTE_METADATA = 'nexus:idempotent_route';

export interface IdempotentRouteOptions {
  readonly required?: boolean | undefined;
  readonly ttlSeconds?: number | undefined;
}

export const IdempotentRoute = (options: IdempotentRouteOptions = {}): MethodDecorator =>
  SetMetadata(IDEMPOTENT_ROUTE_METADATA, options);

interface HttpRequestWithAuth {
  readonly method: string;
  readonly path?: string | undefined;
  readonly url?: string | undefined;
  readonly ip?: string | undefined;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body?: unknown;
  readonly organizationId?: string | undefined;
  readonly user?: {
    readonly userId: string;
    readonly email: string;
    readonly organizationId: string;
  };
  readonly agent?: {
    readonly agentId: string;
    readonly organizationId: string;
  };
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly idempotencyService: IdempotencyService,
    @Optional() private readonly organizationsStore?: OrganizationsStore
  ) {}

  private async resolveTtlSeconds(
    explicitTtlSeconds: number | undefined,
    organizationId: string
  ): Promise<number | undefined> {
    if (explicitTtlSeconds !== undefined) {
      return explicitTtlSeconds;
    }
    if (this.organizationsStore === undefined || organizationId.trim().length === 0) {
      return undefined;
    }
    const org = await this.organizationsStore.findOrganizationByIdScoped(organizationId);
    return org?.settings.idempotencyTtlSeconds;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options =
      this.reflector.get<IdempotentRouteOptions | undefined>(
        IDEMPOTENT_ROUTE_METADATA,
        context.getHandler()
      ) ?? {};

    const http = context.switchToHttp();
    const request = http.getRequest<HttpRequestWithAuth>();
    const rawHeader = request.headers[IDEMPOTENCY_KEY_HEADER];
    const idempotencyKey = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const organizationId =
      request.agent?.organizationId ?? request.user?.organizationId ?? request.organizationId ?? '';
    const resource = request.path ?? request.url ?? 'unknown';
    const actionType = `${request.method.toUpperCase()}:${resource}`;

    return from(
      this.resolveTtlSeconds(options.ttlSeconds, organizationId)
        .then((ttlSeconds) =>
          this.idempotencyService.executeIdempotentRequest({
            organizationId,
            actorUserId: request.user?.userId ?? null,
            actorEmail:
              request.user?.email ??
              (request.agent !== undefined ? `agent:${request.agent.agentId}` : undefined),
            idempotencyKey,
            required: options.required,
            actionType,
            resource,
            requestPayload: request.body ?? {},
            ttlSeconds,
            ipAddress: request.ip,
            execute: async () => lastValueFrom(next.handle()),
          })
        )
        .then((outcome) => outcome.result)
    );
  }
}
