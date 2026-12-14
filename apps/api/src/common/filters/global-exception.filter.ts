import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

import { safeLogJson, DatabaseCapacityError } from '@nexus/shared';
/**
 * @nexus/api - Global Exception Filter
 * Phase 8: Standardized API error responses without leaking stack traces
 */

interface HttpRequestLike {
  readonly method?: string;
  readonly url?: string;
  readonly requestId?: string;
}

interface HttpResponseLike {
  status(code: number): HttpResponseLike;
  setHeader?(name: string, value: string): unknown;
  json(body: unknown): unknown;
}

function isStructuredErrorResponse(
  value: unknown
): value is { readonly status: 'error'; readonly message: string } {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const record = value as Record<string, unknown>;
  return record['status'] === 'error' && typeof record['message'] === 'string';
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<HttpRequestLike>();
    const response = ctx.getResponse<HttpResponseLike>();

    const requestId = request.requestId ?? 'unknown';
    const method = request.method ?? 'UNKNOWN';
    const path = request.url?.split('?')[0] ?? 'unknown';

    if (exception instanceof DatabaseCapacityError) {
      response.setHeader?.('Retry-After', '1');
      response.status(503).json({
        status: 'error',
        message: 'Database temporarily at capacity',
        code: 'DATABASE_CAPACITY',
        requestId,
      });
      return;
    }
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const rawResponse = exception.getResponse();

      this.logger.warn(
        safeLogJson({
          level: 'warn',
          requestId,
          method,
          path,
          statusCode,
          message: exception.message,
        })
      );

      if (isStructuredErrorResponse(rawResponse)) {
        response.status(statusCode).json({
          ...rawResponse,
          requestId,
        });
        return;
      }

      const message =
        typeof rawResponse === 'string'
          ? rawResponse
          : typeof (rawResponse as Record<string, unknown>)['message'] === 'string'
            ? ((rawResponse as Record<string, unknown>)['message'] as string)
            : exception.message;

      response.status(statusCode).json({
        status: 'error',
        message,
        code: `HTTP_${statusCode}`,
        requestId,
        ...(typeof rawResponse === 'object' &&
        rawResponse !== null &&
        Array.isArray((rawResponse as Record<string, unknown>)['message'])
          ? { details: (rawResponse as Record<string, unknown>)['message'] }
          : {}),
      });
      return;
    }

    const errorMessage = exception instanceof Error ? exception.message : String(exception);
    const errorStack = exception instanceof Error ? exception.stack : undefined;

    this.logger.error(
      safeLogJson({
        level: 'error',
        requestId,
        method,
        path,
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        error: errorMessage,
        stack: errorStack,
      })
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      status: 'error',
      message: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
      requestId,
    });
  }
}
