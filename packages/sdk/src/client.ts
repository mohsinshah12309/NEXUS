/**
 * @nexus/sdk - NEXUS Typed Developer SDK Client
 * Phase 56: executions.create, agents.list, workflows.validate, evaluations.run, cursor pagination & retries
 */

import {
  CreateExecutionRequest,
  type CreateExecutionRequestDTO,
  CreateWorkflowRequest,
  type CreateWorkflowRequestDTO,
  type ExecutionResponseDTO,
  type OfflineEvaluationReportResponseDTO,
  type PaginatedAgentsResponseDTO,
  type PromoteAgentRequestDTO,
  RunChaosExperimentRequest,
  type RunChaosExperimentRequestDTO,
  type ChaosExperimentResponseDTO,
  RunOfflineEvaluationRequest,
  type RunOfflineEvaluationRequestDTO,
} from '@nexus/contracts';

import { NexusApiError, NexusAuthError, NexusRateLimitError, NexusValidationError } from './errors';

export interface NexusClientConfig {
  readonly baseUrl: string;
  readonly apiKey?: string | undefined;
  readonly accessToken?: string | undefined;
  readonly organizationId?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxRetries?: number | undefined;
  readonly retryDelayMs?: number | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface CursorPage<TItem> {
  readonly items: readonly TItem[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

export interface WorkflowValidationResult {
  readonly valid: boolean;
  readonly issues: readonly string[];
  readonly normalizedName?: string | undefined;
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

export class NexusClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string | undefined;
  private readonly accessToken?: string | undefined;
  private readonly organizationId?: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly fetchImpl: typeof fetch;

  readonly executions: {
    readonly create: (input: CreateExecutionRequestDTO) => Promise<ExecutionResponseDTO>;
    readonly inspect: (executionId: string) => Promise<Record<string, unknown>>;
    readonly listCursor: (params?: {
      readonly cursor?: string | undefined;
      readonly limit?: number | undefined;
      readonly status?: string | undefined;
    }) => Promise<CursorPage<Record<string, unknown>>>;
    readonly iterateCursor: (params?: {
      readonly limit?: number | undefined;
      readonly status?: string | undefined;
    }) => AsyncGenerator<Record<string, unknown>, void, unknown>;
  };

  readonly agents: {
    readonly list: (params?: {
      readonly page?: number | undefined;
      readonly limit?: number | undefined;
      readonly status?: 'draft' | 'staging' | 'production' | undefined;
    }) => Promise<PaginatedAgentsResponseDTO>;
    readonly promote: (
      agentId: string,
      input: PromoteAgentRequestDTO
    ) => Promise<Record<string, unknown>>;
  };

  readonly workflows: {
    readonly validate: (input: CreateWorkflowRequestDTO) => Promise<WorkflowValidationResult>;
  };

  readonly evaluations: {
    readonly run: (
      input: RunOfflineEvaluationRequestDTO
    ) => Promise<OfflineEvaluationReportResponseDTO>;
  };

  readonly chaos: {
    readonly run: (input: RunChaosExperimentRequestDTO) => Promise<ChaosExperimentResponseDTO>;
  };

  readonly approvals: {
    readonly listPending: () => Promise<{ readonly items: readonly Record<string, unknown>[] }>;
    readonly decide: (
      approvalId: string,
      decision: 'approved' | 'rejected',
      comment?: string
    ) => Promise<Record<string, unknown>>;
  };

  constructor(config: NexusClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.accessToken = config.accessToken;
    this.organizationId = config.organizationId;
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.maxRetries = Math.max(0, config.maxRetries ?? 2);
    this.retryDelayMs = Math.max(0, config.retryDelayMs ?? 50);
    this.fetchImpl = config.fetchImpl ?? fetch;

    const listCursor = async (
      params: {
        readonly cursor?: string | undefined;
        readonly limit?: number | undefined;
        readonly status?: string | undefined;
      } = {}
    ): Promise<CursorPage<Record<string, unknown>>> => {
      const qs = new URLSearchParams();
      qs.set('limit', String(params.limit ?? 20));
      if (params.cursor !== undefined) qs.set('cursor', params.cursor);
      if (params.status !== undefined) qs.set('status', params.status);
      const res = await this.request<{
        readonly items?: readonly Record<string, unknown>[] | undefined;
        readonly nextCursor?: string | null | undefined;
        readonly hasMore?: boolean | undefined;
        readonly pagination?:
          | { readonly hasNext?: boolean | undefined; readonly page?: number | undefined }
          | undefined;
      }>(`/executions/search?${qs.toString()}`);
      const items = res.items ?? [];
      const nextCursor =
        res.nextCursor ??
        (res.pagination?.hasNext === true && res.pagination.page !== undefined
          ? String(res.pagination.page + 1)
          : null);
      return {
        items,
        nextCursor,
        hasMore: res.hasMore ?? nextCursor !== null,
      };
    };

    const iterateCursor = async function* (
      params: {
        readonly limit?: number | undefined;
        readonly status?: string | undefined;
      } = {}
    ): AsyncGenerator<Record<string, unknown>, void, unknown> {
      let cursor: string | undefined;
      for (let safetyPages = 0; safetyPages < 100; safetyPages += 1) {
        const page = await listCursor({
          cursor,
          limit: params.limit,
          status: params.status,
        });
        for (const item of page.items) {
          yield item;
        }
        if (!page.hasMore || page.nextCursor === null) {
          break;
        }
        cursor = page.nextCursor;
      }
    };

    this.executions = {
      create: async (input: CreateExecutionRequestDTO): Promise<ExecutionResponseDTO> => {
        const parsed = CreateExecutionRequest.safeParse(input);
        if (!parsed.success) {
          throw new NexusValidationError(
            'Invalid execution payload',
            parsed.error.flatten(),
            parsed.error.issues
          );
        }
        return this.request<ExecutionResponseDTO>('/executions', {
          method: 'POST',
          body: parsed.data,
        });
      },
      inspect: (executionId: string): Promise<Record<string, unknown>> =>
        this.request<Record<string, unknown>>(`/executions/${encodeURIComponent(executionId)}`),
      listCursor,
      iterateCursor,
    };

    this.agents = {
      list: (params = {}): Promise<PaginatedAgentsResponseDTO> => {
        const qs = new URLSearchParams();
        if (params.page !== undefined) qs.set('page', String(params.page));
        if (params.limit !== undefined) qs.set('limit', String(params.limit));
        if (params.status !== undefined) qs.set('status', params.status);
        const queryStr = qs.toString();
        return this.request<PaginatedAgentsResponseDTO>(
          `/agents${queryStr.length > 0 ? `?${queryStr}` : ''}`
        );
      },
      promote: (agentId: string, input: PromoteAgentRequestDTO): Promise<Record<string, unknown>> =>
        this.request<Record<string, unknown>>(`/agents/${encodeURIComponent(agentId)}/promote`, {
          method: 'POST',
          body: input,
        }),
    };

    this.workflows = {
      validate: async (input: CreateWorkflowRequestDTO): Promise<WorkflowValidationResult> => {
        const parsed = CreateWorkflowRequest.safeParse(input);
        if (!parsed.success) {
          return {
            valid: false,
            issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
          };
        }
        return {
          valid: true,
          issues: [],
          normalizedName: parsed.data.name,
        };
      },
    };

    this.evaluations = {
      run: async (
        input: RunOfflineEvaluationRequestDTO
      ): Promise<OfflineEvaluationReportResponseDTO> => {
        const parsed = RunOfflineEvaluationRequest.safeParse(input);
        if (!parsed.success) {
          throw new NexusValidationError(
            'Invalid evaluation run configuration',
            parsed.error.flatten(),
            parsed.error.issues
          );
        }
        return this.request<OfflineEvaluationReportResponseDTO>('/evaluations/runs', {
          method: 'POST',
          body: parsed.data,
        });
      },
    };

    this.chaos = {
      run: async (input: RunChaosExperimentRequestDTO): Promise<ChaosExperimentResponseDTO> => {
        const parsed = RunChaosExperimentRequest.safeParse(input);
        if (!parsed.success) {
          throw new NexusValidationError(
            'Invalid chaos experiment payload',
            parsed.error.flatten(),
            parsed.error.issues
          );
        }
        return this.request<ChaosExperimentResponseDTO>('/failure-lab/experiments', {
          method: 'POST',
          body: parsed.data,
        });
      },
    };

    this.approvals = {
      listPending: (): Promise<{ readonly items: readonly Record<string, unknown>[] }> =>
        this.request<{ readonly items: readonly Record<string, unknown>[] }>(
          '/approvals?status=pending'
        ),
      decide: (
        approvalId: string,
        decision: 'approved' | 'rejected',
        comment = 'Decided via NEXUS SDK'
      ): Promise<Record<string, unknown>> =>
        this.request<Record<string, unknown>>(
          `/approvals/${encodeURIComponent(approvalId)}/decide`,
          {
            method: 'POST',
            body: { decision, comment },
          }
        ),
    };
  }

  async request<TResponse>(
    path: string,
    init: {
      readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | undefined;
      readonly body?: unknown;
      readonly signal?: AbortSignal | undefined;
    } = {}
  ): Promise<TResponse> {
    const cancelled = (): NexusApiError =>
      new NexusApiError({ status: 0, code: 'CANCELLED', message: 'Request cancelled' });
    const method = init.method ?? 'GET';
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (this.accessToken !== undefined && this.accessToken.length > 0) {
      headers['Authorization'] = `Bearer ${this.accessToken}`;
    } else if (this.apiKey !== undefined && this.apiKey.length > 0) {
      headers['X-Nexus-Api-Key'] = this.apiKey;
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    if (this.organizationId !== undefined && this.organizationId.length > 0) {
      headers['X-Org-Id'] = this.organizationId;
    }

    let serializedBody: string | undefined;
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(init.body);
    }

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      if (init.signal?.aborted) throw cancelled();
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => {
        controller.abort();
      }, this.timeoutMs);

      try {
        const response = await this.fetchImpl(url, {
          method,
          headers,
          signal: init.signal
            ? AbortSignal.any([init.signal, controller.signal])
            : controller.signal,
          ...(serializedBody !== undefined ? { body: serializedBody } : {}),
        });

        const contentType = response.headers.get('content-type') ?? '';
        const parsed: unknown = contentType.includes('application/json')
          ? await response.json()
          : await response.text();

        clearTimeout(timeoutHandle);
        if (!response.ok) {
          if (
            RETRYABLE_STATUSES.has(response.status) &&
            method === 'GET' &&
            attempt < this.maxRetries
          ) {
            await this.sleep(this.retryDelayMs * 2 ** attempt, init.signal);
            continue;
          }
          throw this.mapHttpError(response.status, response.headers, parsed);
        }

        return parsed as TResponse;
      } catch (error: unknown) {
        clearTimeout(timeoutHandle);
        if (init.signal?.aborted) throw cancelled();
        if (error instanceof NexusApiError) {
          throw error;
        }
        if (method === 'GET' && attempt < this.maxRetries) {
          await this.sleep(this.retryDelayMs * 2 ** attempt, init.signal);
          continue;
        }
        throw new NexusApiError({
          status: 0,
          code: 'NETWORK_OR_TIMEOUT',
          message: error instanceof Error ? error.message : 'Request failed',
        });
      }
    }
    throw new NexusApiError({
      status: 0,
      code: 'NETWORK_OR_TIMEOUT',
      message: 'Exhausted retries',
    });
  }

  private mapHttpError(status: number, headers: Headers, body: unknown): NexusApiError {
    const obj =
      typeof body === 'object' && body !== null
        ? (body as {
            readonly message?: unknown;
            readonly code?: unknown;
            readonly details?: unknown;
          })
        : undefined;
    const message =
      typeof obj?.message === 'string' ? obj.message : `NEXUS API request failed (${status})`;

    if (status === 401 || status === 403) {
      return new NexusAuthError(message, status, obj?.details);
    }
    if (status === 400 || status === 422) {
      return new NexusValidationError(message, obj?.details);
    }
    if (status === 429) {
      const retryHeader = headers.get('retry-after');
      const retryAfter = retryHeader !== null ? Number.parseInt(retryHeader, 10) || 60 : 60;
      return new NexusRateLimitError(message, retryAfter, obj?.details);
    }
    return new NexusApiError({
      status,
      message,
      code: typeof obj?.code === 'string' ? obj.code : undefined,
      details: obj?.details,
    });
  }

  private sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done, { once: true });
      if (signal?.aborted) done();
    });
  }
}
