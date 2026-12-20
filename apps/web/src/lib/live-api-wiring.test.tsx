import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import AgentsPage from '../app/agents/page';
import ApprovalsPage from '../app/approvals/view';
import CostsPage from '../app/costs/view';
import DlqPage from '../app/dlq/view';
import EvaluationsPage from '../app/evaluations/view';
import ExecutionsExplorerPage from '../app/executions/view';
import FailureLabPage from '../app/failure-lab/page';
import TracePage from '../app/traces/[id]/view';
import { mapApiEvalReportToUi } from '../components/evaluations/EvaluationsDashboard';
import { LiveSyncStatusBar } from '../components/ui/LiveSyncStatusBar';

import { mapApiAgentToUiSummary, NexusWebApiClient, type NexusWebApiError } from './api-client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Phase 66 Live Web UI API Wiring tests', () => {
  it('calls all operational /api/v1 endpoints with credentials: include and typed payloads', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ organizationId: 'org-1', items: [] })) // listPendingApprovals
      .mockResolvedValueOnce(jsonResponse({ items: [] })) // getApprovalTemplates
      .mockResolvedValueOnce(
        jsonResponse({
          totalCount: 1,
          statusCounts: { pending: 0, approved: 1, rejected: 0, expired: 0, revoked: 0 },
          approvalRate: 1,
          averageDecisionTimeMs: 1200,
        })
      ) // getApprovalAnalytics
      .mockResolvedValueOnce(jsonResponse({ id: 'apr-1', status: 'approved' })) // decideApproval
      .mockResolvedValueOnce(jsonResponse({ id: 'apr-2', status: 'revoked' })) // revokeApproval
      .mockResolvedValueOnce(jsonResponse({ updatedCount: 2, items: [] })) // bulkDecideApprovals
      .mockResolvedValueOnce(jsonResponse({ organizationId: 'org-1', items: [] })) // listDlqEntries
      .mockResolvedValueOnce(
        jsonResponse({
          organizationId: 'org-1',
          totalEntries: 0,
          pendingCount: 0,
          alertThreshold: 5,
          alertTriggered: false,
          byAgent: [],
          byTool: [],
          byErrorType: [],
        })
      ) // getDlqMetrics
      .mockResolvedValueOnce(jsonResponse({ id: 'dlq-1', resolutionStatus: 'retried' })) // retryDlqEntry
      .mockResolvedValueOnce(jsonResponse({ id: 'dlq-2', resolutionStatus: 'aborted' })) // abortDlqEntry
      .mockResolvedValueOnce(jsonResponse({ id: 'dlq-3', resolutionStatus: 'escalated' })) // escalateDlqEntry
      .mockResolvedValueOnce(jsonResponse({ organizationId: 'org-1', items: [] })) // listCostModels
      .mockResolvedValueOnce(jsonResponse({ organizationId: 'org-1', items: [] })) // listBudgets
      .mockResolvedValueOnce(
        jsonResponse({
          organizationId: 'org-1',
          granularity: 'monthly',
          currency: 'USD',
          totalCostUsd: 1.25,
          buckets: [],
        })
      ) // getCostHistory
      .mockResolvedValueOnce(jsonResponse({ organizationId: 'org-1', items: [] })) // listEvaluationCases
      .mockResolvedValueOnce(jsonResponse({ organizationId: 'org-1', items: [] })) // listEvaluationRuns
      .mockResolvedValueOnce(
        jsonResponse({
          runId: 'run-1',
          organizationId: 'org-1',
          agentVersionId: 'baseline-agent-v1',
          evaluatorMode: 'fuzzy_match',
          status: 'completed',
          totalCases: 10,
          passedCount: 9,
          failedCount: 1,
          passRate: 0.9,
          averageToolAccuracy: 0.95,
          policyComplianceRate: 1,
          totalDurationMs: 250,
          totalCostUsd: 0.01,
          regressionDelta: null,
          previousRunId: null,
          results: [],
          failedCases: [],
          startedAt: '2026-12-12T00:00:00.000Z',
          completedAt: '2026-12-12T00:00:01.000Z',
        })
      ) // runOfflineEvaluation
      .mockResolvedValueOnce(
        jsonResponse({
          organizationId: 'org-1',
          query: 'timeout',
          page: 2,
          limit: 10,
          total: 1,
          totalPages: 1,
          items: [],
        })
      ) // searchExecutions
      .mockResolvedValueOnce(
        jsonResponse({
          format: 'nexus-otel-trace-v1',
          exportedAt: '2026-12-12T00:00:00.000Z',
          report: {
            traceId: 'trace-1',
            executionId: 'exec-1',
            totalDurationMs: 120,
            medianSpanDurationMs: 60,
            anomalyThresholdMultiplier: 2,
            anomalyCount: 0,
            hasErrors: false,
            spanCount: 1,
            spans: [],
            breakdown: {
              llmMs: 60,
              toolMs: 60,
              approvalWaitMs: 0,
              orchestrationMs: 0,
              totalMs: 120,
              llmPct: 50,
              toolPct: 50,
              approvalWaitPct: 0,
              orchestrationPct: 0,
            },
            spanLinks: [],
          },
        })
      ) // getExecutionTrace
      .mockResolvedValueOnce(jsonResponse({ items: [], overallResilienceScorePct: 100 })) // listChaosExperiments
      .mockResolvedValueOnce(
        jsonResponse({
          id: 'chaos-1',
          targetAgentId: 'triage-agent',
          scenario: 'llm_timeout',
          environment: 'staging',
          probability: 0.25,
          durationSeconds: 30,
          injectedCount: 3,
          handledCount: 3,
          recoveryTimeMs: 220,
          resilienceScorePct: 100,
          systemResponse: 'Fallback succeeded',
          createdAt: '2026-12-12T00:00:00.000Z',
        })
      ); // runChaosExperiment

    const client = new NexusWebApiClient({
      baseUrl: '/api/v1',
      fetchImpl: fetchMock,
    });

    await client.listPendingApprovals();
    await client.getApprovalTemplates();
    await client.getApprovalAnalytics();
    await client.decideApproval('apr-1', { decision: 'approve', comment: 'LGTM' });
    await client.revokeApproval('apr-2', 'No longer needed');
    await client.bulkDecideApprovals({ approvalIds: ['apr-3'], decision: 'approve' });
    await client.listDlqEntries({ resolutionStatus: 'pending', limit: 25 });
    await client.getDlqMetrics();
    await client.retryDlqEntry('dlq-1', 'retry now');
    await client.abortDlqEntry('dlq-2', 'abort now');
    await client.escalateDlqEntry('dlq-3', { escalatedTo: 'oncall' });
    await client.listCostModels();
    await client.listBudgets();
    const costHist = await client.getCostHistory('monthly');
    expect(costHist.totalCostUsd).toBe(1.25);
    await client.listEvaluationCases();
    await client.listEvaluationRuns();
    const evalRun = await client.runOfflineEvaluation({ agentVersionId: 'baseline-agent-v1' });
    expect(evalRun.runId).toBe('run-1');
    const searchRes = await client.searchExecutions({ q: 'timeout', page: 2, limit: 10 });
    expect(searchRes.query).toBe('timeout');
    const traceRes = await client.getExecutionTrace('exec-1');
    expect(traceRes.report.traceId).toBe('trace-1');
    await client.listChaosExperiments();
    const chaosRes = await client.runChaosExperiment({
      targetAgentId: 'triage-agent',
      scenario: 'llm_timeout',
    });
    expect(chaosRes.id).toBe('chaos-1');

    expect(fetchMock).toHaveBeenCalledTimes(21);
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toEqual([
      '/api/v1/approvals/pending',
      '/api/v1/approvals/templates',
      '/api/v1/approvals/analytics',
      '/api/v1/approvals/apr-1/decision',
      '/api/v1/approvals/apr-2/revoke',
      '/api/v1/approvals/bulk-decision',
      '/api/v1/dlq?resolutionStatus=pending&limit=25',
      '/api/v1/dlq/metrics',
      '/api/v1/dlq/dlq-1/retry',
      '/api/v1/dlq/dlq-2/abort',
      '/api/v1/dlq/dlq-3/escalate',
      '/api/v1/costs/models',
      '/api/v1/costs/budgets',
      '/api/v1/costs/history?granularity=monthly',
      '/api/v1/evaluations/cases',
      '/api/v1/evaluations/runs',
      '/api/v1/evaluations/runs',
      '/api/v1/executions/search?q=timeout&page=2&limit=10',
      '/api/v1/executions/exec-1/trace',
      '/api/v1/failure-lab/experiments',
      '/api/v1/failure-lab/experiments',
    ]);

    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.credentials).toBe('include');
    }
  });

  it('does not fake success when backend is offline or returns an HTTP error', async () => {
    const offlineFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse({ message: 'Unauthorized', code: 'UNAUTHORIZED' }, 401));

    const client = new NexusWebApiClient({
      baseUrl: '/api/v1',
      fetchImpl: offlineFetch,
    });

    await expect(client.listPendingApprovals()).rejects.toThrow('Failed to fetch');
    await expect(client.decideApproval('apr-1', { decision: 'approve' })).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    } satisfies Partial<NexusWebApiError>);
  });

  it('maps API agent and evaluation DTOs cleanly to UI view models', () => {
    const uiAgent = mapApiAgentToUiSummary({
      id: 'ag-1',
      organizationId: 'org-1',
      name: 'Live Triage',
      description: 'desc',
      status: 'production',
      version: 4,
      modelConfig: { modelName: 'gpt-4o' },
      budgetLimit: 40,
      readinessScorecard: { overallScore: 93 },
    });
    expect(uiAgent).toEqual({
      id: 'ag-1',
      name: 'Live Triage',
      status: 'production',
      version: 4,
      modelName: 'gpt-4o',
      budgetLimit: 40,
      readinessScore: 93,
    });

    const uiEval = mapApiEvalReportToUi({
      runId: 'run-2',
      organizationId: 'org-1',
      agentVersionId: 'v2',
      evaluatorMode: 'fuzzy_match',
      status: 'completed',
      totalCases: 2,
      passedCount: 1,
      failedCount: 1,
      passRate: 0.5,
      averageToolAccuracy: 0.75,
      policyComplianceRate: 0.5,
      totalDurationMs: 100,
      totalCostUsd: 0.002,
      regressionDelta: -0.1,
      previousRunId: null,
      results: [],
      failedCases: [
        {
          caseId: 'case-1',
          passed: false,
          expectedOutput: { action: 'restart' },
          actualOutput: { action: 'drop' },
          toolAccuracy: 0.5,
          policyCompliance: false,
          durationMs: 50,
          costUsd: 0.001,
        },
      ],
      startedAt: '2026-12-12T00:00:00.000Z',
      completedAt: '2026-12-12T00:00:01.000Z',
    });
    expect(uiEval.failedCases[0]?.expectedSummary).toBe('{"action":"restart"}');
    expect(uiEval.failedCases[0]?.actualSummary).toBe('{"action":"drop"}');
  });

  it('renders Connected vs Preview status badges truthfully across all operational routes', () => {
    const connectedHtml = renderToStaticMarkup(
      <LiveSyncStatusBar
        status="connected"
        isSyncing={false}
        lastSyncedAt="12:34:56Z"
        onRefresh={vi.fn()}
      />
    );
    expect(connectedHtml).toContain('Live API Connected');
    expect(connectedHtml).toContain('nx-badge-success');
    expect(connectedHtml).toContain('Synced 12:34:56Z');
    expect(connectedHtml).toContain('Refresh');

    const offlineHtml = renderToStaticMarkup(
      <LiveSyncStatusBar
        status="offline"
        isSyncing={false}
        errorMessage="HTTP 401"
        onRefresh={vi.fn()}
      />
    );
    expect(offlineHtml).toContain('Offline Preview');
    expect(offlineHtml).toContain('nx-badge-warning');
    expect(offlineHtml).not.toContain('HTTP 401');

    const pagesHtml = [
      renderToStaticMarkup(<ApprovalsPage />),
      renderToStaticMarkup(<DlqPage />),
      renderToStaticMarkup(<CostsPage />),
      renderToStaticMarkup(<EvaluationsPage />),
      renderToStaticMarkup(<FailureLabPage />),
      renderToStaticMarkup(<TracePage params={{ id: 'exec-live-1' }} />),
      renderToStaticMarkup(<AgentsPage />),
      renderToStaticMarkup(<ExecutionsExplorerPage />),
    ];

    for (const html of pagesHtml) {
      expect(html).toContain('Offline Preview');
      expect(html).toContain('Refresh');
    }
  });
});
