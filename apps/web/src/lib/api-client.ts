/**
 * @nexus/web - Typed API Client Wrapper
 * Phase 49 & Phase 66: Centralized fetch wrapper with Bearer/cookie auth headers,
 * Request-Id tracing, AbortSignal composition, error normalization & live operational endpoints
 */

import type { ChaosEnvironment, ChaosScenario } from '@nexus/shared/failure-lab';

import type { UiAgentSummary } from '../components/agents/AgentsDirectory';
import type {
  ApprovalUiAnalytics,
  ApprovalUiItem,
  ApprovalUiTemplate,
} from '../components/approvals/approval-types';
import type {
  CostUiBudgetStatus,
  CostUiHistoryBucket,
  CostUiModelRate,
} from '../components/costs/cost-types';
import type { DlqUiEntry, DlqUiMetrics } from '../components/dlq/dlq-types';
import type {
  ExplorerExecutionItem,
  ExplorerStatsSummary,
} from '../components/executions/explorer-types';
import type { UiChaosExperimentItem } from '../components/failure-lab/FailureLabDashboard';
import type { TraceUiReport } from '../components/traces/trace-types';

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

export interface ApiPendingApprovalsResponse {
  readonly organizationId: string;
  readonly items: readonly ApprovalUiItem[];
}

export interface ApiApprovalTemplatesResponse {
  readonly items: readonly ApprovalUiTemplate[];
}

export interface ApiBulkApprovalDecisionResponse {
  readonly organizationId: string;
  readonly decision: 'approve' | 'reject';
  readonly updatedCount: number;
  readonly approvalIds: readonly string[];
  readonly items: readonly ApprovalUiItem[];
}

export interface ApiDlqListResponse {
  readonly organizationId: string;
  readonly items: readonly DlqUiEntry[];
}

export interface ApiCostModelsResponse {
  readonly organizationId: string;
  readonly items: readonly CostUiModelRate[];
}

export interface ApiBudgetsResponse {
  readonly organizationId: string;
  readonly items: readonly CostUiBudgetStatus[];
}

export interface ApiCostHistoryResponse {
  readonly organizationId: string;
  readonly granularity: 'daily' | 'monthly';
  readonly currency: 'USD';
  readonly totalCostUsd: number;
  readonly buckets: readonly CostUiHistoryBucket[];
}

export interface ApiEvaluationResultItem {
  readonly caseId: string;
  readonly passed: boolean;
  readonly actualOutput?: unknown;
  readonly expectedOutput?: unknown;
  readonly toolAccuracy: number;
  readonly policyCompliance: boolean;
  readonly durationMs: number;
  readonly costUsd: number;
}

export interface ApiOfflineEvaluationReport {
  readonly runId: string;
  readonly organizationId: string;
  readonly agentVersionId: string;
  readonly evaluatorMode: 'exact_match' | 'fuzzy_match' | 'llm_judge';
  readonly status: 'pending' | 'running' | 'completed' | 'failed';
  readonly totalCases: number;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly passRate: number;
  readonly averageToolAccuracy: number;
  readonly policyComplianceRate: number;
  readonly totalDurationMs: number;
  readonly totalCostUsd: number;
  readonly regressionDelta: number | null;
  readonly previousRunId: string | null;
  readonly results: readonly ApiEvaluationResultItem[];
  readonly failedCases: readonly ApiEvaluationResultItem[];
  readonly startedAt: string;
  readonly completedAt: string | null;
}

export interface ApiEvaluationRunsResponse {
  readonly organizationId: string;
  readonly items: readonly ApiOfflineEvaluationReport[];
}

export interface ApiEvaluationCasesResponse {
  readonly organizationId: string;
  readonly items: readonly Record<string, unknown>[];
}

export interface ApiAgentRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly status: 'draft' | 'staging' | 'production';
  readonly version: number;
  readonly modelConfig: {
    readonly modelName: string;
  };
  readonly budgetLimit: number;
  readonly readinessScorecard?:
    | {
        readonly overallScore?: number | undefined;
      }
    | undefined;
}

export interface ApiPaginatedAgentsResponse {
  readonly organizationId: string;
  readonly items: readonly ApiAgentRecord[];
  readonly pagination: {
    readonly page: number;
    readonly limit: number;
    readonly total: number;
    readonly totalPages: number;
    readonly hasNext: boolean;
  };
}

export interface ApiExecutionSearchResponse {
  readonly organizationId: string;
  readonly query: string;
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
  readonly items: readonly ExplorerExecutionItem[];
}

export interface ApiExportedTraceResponse {
  readonly format: 'nexus-otel-trace-v1';
  readonly exportedAt: string;
  readonly report: TraceUiReport;
}

export interface ApiChaosExperimentsResponse {
  readonly items: readonly UiChaosExperimentItem[];
  readonly overallResilienceScorePct: number;
}

export function mapApiAgentToUiSummary(agent: ApiAgentRecord): UiAgentSummary {
  return {
    id: agent.id,
    name: agent.name,
    status: agent.status,
    version: agent.version,
    modelName: agent.modelConfig?.modelName ?? 'unknown',
    budgetLimit: agent.budgetLimit,
    readinessScore: agent.readinessScorecard?.overallScore,
  };
}

function createCombinedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal | undefined
): { readonly signal: AbortSignal; readonly cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort();
  };

  if (externalSignal !== undefined) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: (): void => {
      clearTimeout(timer);
      if (externalSignal !== undefined) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export class NexusWebApiClient {
  private readonly baseUrl: string;
  private readonly getAccessToken?: (() => string | null | undefined) | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(config: NexusWebApiClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.getAccessToken =
      config.getAccessToken ??
      (this.baseUrl === '/api/v1'
        ? (): string | null => {
            try {
              return globalThis.sessionStorage?.getItem('nexus.dashboard') ?? null;
            } catch {
              return null;
            }
          }
        : undefined);
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = config.timeoutMs ?? 15000;
  }

  async request<TResponse>(
    path: string,
    init: {
      readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | undefined;
      readonly body?: unknown;
      readonly headers?: Readonly<Record<string, string>> | undefined;
      readonly requestId?: string | undefined;
      readonly signal?: AbortSignal | undefined;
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

    const { signal, cleanup } = createCombinedSignal(this.timeoutMs, init.signal);

    try {
      const response = await this.fetchImpl(url, {
        method,
        headers: requestHeaders,
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        signal,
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
      cleanup();
    }
  }

  getExecutionStats(
    windowHours = 24,
    signal?: AbortSignal | undefined
  ): Promise<ExplorerStatsSummary & Record<string, unknown>> {
    return this.request<ExplorerStatsSummary & Record<string, unknown>>(
      `/executions/stats?hours=${windowHours}`,
      { signal }
    );
  }

  searchExecutions(
    params: {
      readonly q?: string | undefined;
      readonly page?: number | undefined;
      readonly limit?: number | undefined;
    } = {},
    signal?: AbortSignal | undefined
  ): Promise<ApiExecutionSearchResponse> {
    const query = new URLSearchParams();
    if (params.q !== undefined && params.q.trim().length > 0) {
      query.set('q', params.q.trim());
    }
    if (params.page !== undefined) {
      query.set('page', String(params.page));
    }
    if (params.limit !== undefined) {
      query.set('limit', String(params.limit));
    }
    const qs = query.toString();
    return this.request<ApiExecutionSearchResponse>(
      `/executions/search${qs.length > 0 ? `?${qs}` : ''}`,
      { signal }
    );
  }

  getExecutionTrace(
    executionId: string,
    signal?: AbortSignal | undefined
  ): Promise<ApiExportedTraceResponse> {
    return this.request<ApiExportedTraceResponse>(
      `/executions/${encodeURIComponent(executionId)}/trace`,
      { signal }
    );
  }

  listAgents(
    page = 1,
    limit = 20,
    signal?: AbortSignal | undefined
  ): Promise<ApiPaginatedAgentsResponse> {
    const query = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    return this.request<ApiPaginatedAgentsResponse>(`/agents?${query.toString()}`, { signal });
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

  listPendingApprovals(signal?: AbortSignal | undefined): Promise<ApiPendingApprovalsResponse> {
    return this.request<ApiPendingApprovalsResponse>('/approvals/pending', { signal });
  }

  getApprovalTemplates(signal?: AbortSignal | undefined): Promise<ApiApprovalTemplatesResponse> {
    return this.request<ApiApprovalTemplatesResponse>('/approvals/templates', { signal });
  }

  getApprovalAnalytics(signal?: AbortSignal | undefined): Promise<ApprovalUiAnalytics> {
    return this.request<ApprovalUiAnalytics>('/approvals/analytics', { signal });
  }

  decideApproval(
    approvalId: string,
    input: { readonly decision: 'approve' | 'reject'; readonly comment?: string | undefined }
  ): Promise<ApprovalUiItem> {
    return this.request<ApprovalUiItem>(`/approvals/${encodeURIComponent(approvalId)}/decision`, {
      method: 'POST',
      body: input,
    });
  }

  revokeApproval(approvalId: string, reason?: string | undefined): Promise<ApprovalUiItem> {
    return this.request<ApprovalUiItem>(`/approvals/${encodeURIComponent(approvalId)}/revoke`, {
      method: 'POST',
      body: reason !== undefined ? { reason } : {},
    });
  }

  bulkDecideApprovals(input: {
    readonly approvalIds: readonly string[];
    readonly decision: 'approve' | 'reject';
    readonly comment?: string | undefined;
  }): Promise<ApiBulkApprovalDecisionResponse> {
    return this.request<ApiBulkApprovalDecisionResponse>('/approvals/bulk-decision', {
      method: 'POST',
      body: input,
    });
  }

  listDlqEntries(
    params: {
      readonly resolutionStatus?: string | undefined;
      readonly limit?: number | undefined;
    } = {},
    signal?: AbortSignal | undefined
  ): Promise<ApiDlqListResponse> {
    const query = new URLSearchParams();
    if (params.resolutionStatus !== undefined) {
      query.set('resolutionStatus', params.resolutionStatus);
    }
    if (params.limit !== undefined) {
      query.set('limit', String(params.limit));
    }
    const qs = query.toString();
    return this.request<ApiDlqListResponse>(`/dlq${qs.length > 0 ? `?${qs}` : ''}`, { signal });
  }

  getDlqMetrics(signal?: AbortSignal | undefined): Promise<DlqUiMetrics> {
    return this.request<DlqUiMetrics>('/dlq/metrics', { signal });
  }

  retryDlqEntry(id: string, notes?: string | undefined): Promise<DlqUiEntry> {
    return this.request<DlqUiEntry>(`/dlq/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
      body: notes !== undefined ? { notes } : {},
    });
  }

  abortDlqEntry(id: string, notes?: string | undefined): Promise<DlqUiEntry> {
    return this.request<DlqUiEntry>(`/dlq/${encodeURIComponent(id)}/abort`, {
      method: 'POST',
      body: notes !== undefined ? { notes } : {},
    });
  }

  escalateDlqEntry(
    id: string,
    input: { readonly notes?: string | undefined; readonly escalatedTo?: string | undefined } = {}
  ): Promise<DlqUiEntry> {
    return this.request<DlqUiEntry>(`/dlq/${encodeURIComponent(id)}/escalate`, {
      method: 'POST',
      body: input,
    });
  }

  listCostModels(signal?: AbortSignal | undefined): Promise<ApiCostModelsResponse> {
    return this.request<ApiCostModelsResponse>('/costs/models', { signal });
  }

  listBudgets(signal?: AbortSignal | undefined): Promise<ApiBudgetsResponse> {
    return this.request<ApiBudgetsResponse>('/costs/budgets', { signal });
  }

  getCostHistory(
    granularity: 'daily' | 'monthly' = 'daily',
    signal?: AbortSignal | undefined
  ): Promise<ApiCostHistoryResponse> {
    const query = new URLSearchParams({ granularity });
    return this.request<ApiCostHistoryResponse>(`/costs/history?${query.toString()}`, { signal });
  }

  listEvaluationCases(signal?: AbortSignal | undefined): Promise<ApiEvaluationCasesResponse> {
    return this.request<ApiEvaluationCasesResponse>('/evaluations/cases', { signal });
  }

  listEvaluationRuns(
    agentVersionId?: string | undefined,
    signal?: AbortSignal | undefined
  ): Promise<ApiEvaluationRunsResponse> {
    const query = new URLSearchParams();
    if (agentVersionId !== undefined && agentVersionId.trim().length > 0) {
      query.set('agentVersionId', agentVersionId.trim());
    }
    const qs = query.toString();
    return this.request<ApiEvaluationRunsResponse>(
      `/evaluations/runs${qs.length > 0 ? `?${qs}` : ''}`,
      { signal }
    );
  }

  runOfflineEvaluation(input: {
    readonly agentVersionId: string;
    readonly evaluatorMode?: 'exact_match' | 'fuzzy_match' | 'llm_judge' | undefined;
    readonly includeBaselineSuite?: boolean | undefined;
    readonly datasetVersion?: string | undefined;
  }): Promise<ApiOfflineEvaluationReport> {
    return this.request<ApiOfflineEvaluationReport>('/evaluations/runs', {
      method: 'POST',
      body: {
        agentVersionId: input.agentVersionId,
        evaluatorMode: input.evaluatorMode ?? 'fuzzy_match',
        includeBaselineSuite: input.includeBaselineSuite ?? true,
        ...(input.datasetVersion !== undefined ? { datasetVersion: input.datasetVersion } : {}),
      },
    });
  }

  listChaosExperiments(signal?: AbortSignal | undefined): Promise<ApiChaosExperimentsResponse> {
    return this.request<ApiChaosExperimentsResponse>('/failure-lab/experiments', { signal });
  }

  runChaosExperiment(input: {
    readonly targetAgentId: string;
    readonly scenario: ChaosScenario;
    readonly environment?: ChaosEnvironment | undefined;
    readonly probability?: number | undefined;
    readonly durationSeconds?: number | undefined;
    readonly allowProductionOverride?: boolean | undefined;
  }): Promise<UiChaosExperimentItem> {
    return this.request<UiChaosExperimentItem>('/failure-lab/experiments', {
      method: 'POST',
      body: input,
    });
  }
}
