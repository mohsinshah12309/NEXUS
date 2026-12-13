/**
 * @nexus/api - Structured Request Logging Interceptor
 * Phase 8: Logs HTTP requests and durations with X-Request-Id correlation
 */

import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import { type Observable, tap } from 'rxjs';

import { safeLogJson } from '@nexus/shared';

interface LoggedRequest {
  readonly method?: string;
  readonly url?: string;
  readonly requestId?: string;
}

interface LoggedResponse {
  readonly statusCode?: number;
}

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<LoggedRequest>();
    const response = http.getResponse<LoggedResponse>();
    const startedAt = Date.now();

    return next.handle().pipe(
      tap({
        next: (): void => {
          this.logger.log(
            safeLogJson({
              level: 'info',
              requestId: request.requestId ?? 'unknown',
              method: request.method ?? 'UNKNOWN',
              url: request.url?.split('?')[0] ?? 'unknown',
              statusCode: response.statusCode ?? 200,
              durationMs: Date.now() - startedAt,
            })
          );
        },
        error: (error: unknown): void => {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn(
            safeLogJson({
              level: 'warn',
              requestId: request.requestId ?? 'unknown',
              method: request.method ?? 'UNKNOWN',
              url: request.url?.split('?')[0] ?? 'unknown',
              durationMs: Date.now() - startedAt,
              error: message,
            })
          );
        },
      })
    );
  }
}
