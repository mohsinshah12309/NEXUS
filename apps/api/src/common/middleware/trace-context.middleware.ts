/**
 * @nexus/api - W3C Trace Context HTTP Propagation Middleware
 * Phase 36: Propagates traceparent / OpenTelemetry context across HTTP request boundaries
 */

import {
  TRACEPARENT_HEADER,
  extractW3CTraceparentFromHeaders,
  injectW3CTraceHeaders,
  parseTraceparentHeader,
} from '@nexus/observability';

export interface RequestWithTrace {
  headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  traceparent?: string;
  traceId?: string;
}

export interface ResponseWithTraceHeader {
  setHeader(name: string, value: string): void;
}

export function traceContextMiddleware(
  req: RequestWithTrace,
  res: ResponseWithTraceHeader,
  next: () => void
): void {
  const incomingTraceparent = extractW3CTraceparentFromHeaders(req.headers);
  const carrier = injectW3CTraceHeaders({}, incomingTraceparent);
  const traceparent = carrier[TRACEPARENT_HEADER];

  if (traceparent !== undefined) {
    req.traceparent = traceparent;
    const parsed = parseTraceparentHeader(traceparent);
    if (parsed !== undefined) {
      req.traceId = parsed.traceId;
    }
    res.setHeader('traceparent', traceparent);
  }

  next();
}
