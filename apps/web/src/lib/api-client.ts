/**
 * @nexus/web - Typed API Client Wrapper
 * Phase 49: Centralized fetch wrapper with Bearer/cookie auth headers, Request-Id tracing & error normalization
 */

export class NexusWebApiError extends Error {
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
    this.name = 'NexusWebApiError';
    this.status = params.status;
    this.code = params.code ?? `HTTP_${params.status}`;
    this.details = params.details;
  }
}

export interface NexusWebApiClientConfig {
  readonly baseUrl: string;
  readonly getAccessToken?: (() => string | null | undefined) | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
}

export class NexusWebApiClient {
  private readonly baseUrl: string;
  private readonly getAccessToken?: (() => string | null | undefined) | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: NexusWebApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.getAccessToken = config.getAccessToken;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? 15000;
  }

  async request<TResponse>(
    path: string,
    init: {
      readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | undefined;
      readonly body?: unknown;
      readonly headers?: Readonly<Record<string, string>> | undefined;
      readonly requestId?: string | undefined;
    } = {}
  ): Promise<TResponse> {
    const method = init.method ?? 'GET';
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const token = this.getAccessToken?.();
    const requestHeaders: Record<string, string> = {
      Accept: 'application/json',
      'X-Request-Id': init.requestId ?? `web-${Date.now().toString(36)}`,
      ...init.headers,
    };

    if (token !== null && token !== undefined && token.length > 0) {
      requestHeaders['Authorization'] = `Bearer ${token}`;
    }

    let payload: string | undefined;
    if (init.body !== undefined) {
      requestHeaders['Content-Type'] = 'application/json';
      payload = JSON.stringify(init.body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    try {
      const response = await this.fetchImpl(url, {
        method,
        headers: requestHeaders,
        credentials: 'include',
        signal: controller.signal,
        ...(payload !== undefined ? { body: payload } : {}),
      });

      const contentType = response.headers.get('content-type') ?? '';
      const isJson = contentType.includes('application/json');
      const parsed: unknown = isJson ? await response.json() : await response.text();

      if (!response.ok) {
        const errRecord =
          typeof parsed === 'object' && parsed !== null
            ? (parsed as {
                readonly message?: unknown;
                readonly code?: unknown;
                readonly details?: unknown;
              })
            : undefined;
        const message =
          typeof errRecord?.message === 'string'
            ? errRecord.message
            : `API request failed (${response.status})`;
        throw new NexusWebApiError({
          status: response.status,
          message,
          code: typeof errRecord?.code === 'string' ? errRecord.code : undefined,
          details: errRecord?.details,
        });
      }

      return parsed as TResponse;
    } finally {
      clearTimeout(timer);
    }
  }

  getExecutionStats(windowHours = 24): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(`/executions/stats?hours=${windowHours}`);
  }

  listAgents(page = 1, limit = 20): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(`/agents?page=${page}&limit=${limit}`);
  }

  createIncident(input: {
    readonly title: string;
    readonly severity: 'low' | 'medium' | 'high' | 'critical';
    readonly description: string;
  }): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('/incidents', {
      method: 'POST',
      body: input,
    });
  }

  listPendingApprovals(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('/approvals?status=pending');
  }
}
