/**
 * @nexus/sdk - Typed SDK Error Hierarchy
 * Phase 56: Explicit error classes for Auth, Validation, Rate Limit & HTTP failures
 */

export class NexusApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(params: {
    readonly status: number;
    readonly message: string;
    readonly code?: string | undefined;
    readonly details?: unknown;
  }) {
    super(params.message);
    this.name = 'NexusApiError';
    this.status = params.status;
    this.code = params.code ?? `HTTP_${params.status}`;
    this.details = params.details;
  }
}

export class NexusAuthError extends NexusApiError {
  constructor(message: string, status: 401 | 403 = 401, details?: unknown) {
    super({ status, message, code: status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN', details });
    this.name = 'NexusAuthError';
  }
}

export class NexusValidationError extends NexusApiError {
  readonly issues?: readonly unknown[] | undefined;

  constructor(message: string, details?: unknown, issues?: readonly unknown[] | undefined) {
    super({ status: 400, message, code: 'VALIDATION_ERROR', details });
    this.name = 'NexusValidationError';
    this.issues = issues;
  }
}

export class NexusRateLimitError extends NexusApiError {
  readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds = 60, details?: unknown) {
    super({ status: 429, message, code: 'RATE_LIMIT_EXCEEDED', details });
    this.name = 'NexusRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
