/**
 * @nexus/api - Request ID Middleware
 * Phase 8: Correlates requests and logs via X-Request-Id header
 */

import { randomUUID } from 'node:crypto';

export const REQUEST_ID_HEADER = 'x-request-id';

export interface RequestWithId {
  headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  requestId?: string;
}

export interface ResponseWithHeader {
  setHeader(name: string, value: string): void;
}

/**
 * Extract a valid incoming request ID or generate a fresh UUID v4.
 */
export function resolveRequestId(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>
): string {
  const headerValue = headers[REQUEST_ID_HEADER];
  const candidate = Array.isArray(headerValue) ? headerValue[0] : headerValue;

  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (trimmed.length > 0 && trimmed.length <= 128) {
      return trimmed;
    }
  }

  return randomUUID();
}

/**
 * Express/NestJS middleware that assigns and echoes X-Request-Id on every response.
 */
export function requestIdMiddleware(
  req: RequestWithId,
  res: ResponseWithHeader,
  next: () => void
): void {
  const requestId = resolveRequestId(req.headers);
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
