import { describe, expect, it, vi } from 'vitest';

import type { LLMCompletionRequest, LLMCompletionResponse, LLMProvider } from '@nexus/ai-core';
import { Observability } from '@nexus/observability';

import {
  InMemoryExecutionStepRecorder,
  InMemoryRcaBenchmarkStore,
  type InvestigationResult,
  RootCauseAnalyzer,
} from './index';

function createSampleInvestigationResult(): InvestigationResult {
  return {
    executionId: 'exec-rca-1',
    incidentId: 'inc-rca-1',
    organizationId: 'org-rca-1',
    agentId: 'agent-inv-1',
    possibleCauses: [
      {
        cause: 'Unbounded DB pool size in rev-2026.12',
        evidence: [
          'log line: FATAL remaining connection slots are reserved',
          'deployed rev-2026.12 at 2026-12-04T08:10:00Z',
        ],
        confidence: 0.87,
      },
      {
        cause: 'Transient upstream NAT gateway reset',
        evidence: ['runbook net/nat-reset.md intermittent drops'],
        confidence: 0.31,
      },
    ],
    summary: 'Primary signal points to rev-2026.12 exhausting DB slots.',
    toolCallLogs: [
      {
        iteration: 1,
        toolName: 'read-logs',
        input: { service: 'payments-api', level: 'error' },
        output: { entries: [{ message: 'FATAL remaining connection slots are reserved' }] },
        sanitizedOutput:
          '<untrusted_data source="read-logs">FATAL remaining connection slots</untrusted_data>',
        allowed: true,
        success: true,
        durationMs: 12,
        tokens: 45,
        promptInjectionDetected: false,
        attemptedRetry: false,
      },
    ],
    distinctToolsUsed: ['read-logs', 'read-deployments', 'read-runbooks'],
    iterations: 3,
    promptInjectionSignalsDetected: 0,
    totalTokens: 210,
    traceSpanId: 'span-inv-1',
    completedAt: '2026-12-04T08:15:00Z',
  };
}

describe('Phase 23 RootCauseAnalyzer unit tests', () => {
  it('ranks hypotheses descending by confidence, requires evidence & explanation, generates summary, and stores benchmark record', async () => {
    const stepRecorder = new InMemoryExecutionStepRecorder();
    const benchmarkStore = new InMemoryRcaBenchmarkStore();
    const observability = new Observability();
    const spanSpy = vi.spyOn(observability, 'withAgentSpan');

    // Return hypotheses intentionally unsorted to test deterministic ranking
    const rcaProvider: LLMProvider = {
      name: 'mock',
      complete: async (request: LLMCompletionRequest): Promise<LLMCompletionResponse> => ({
        content: JSON.stringify({
          hypotheses: [
            {
              cause: 'Transient NAT gateway packet loss',
              evidence: {
                logSnippets: [],
                deploymentTimestamps: [],
                runbookReferences: ['runbooks/network-nat-drops.md'],
              },
              confidence: 0.25,
              confidenceExplanation:
                'Low correlation because errors began strictly after deployment rather than across all Availability Zones.',
              suggestedRemediation: 'Monitor NAT gateway metrics for packet drops.',
            },
            {
              cause: 'Connection pool leak introduced in release rev-2026.12',
              evidence: {
                logSnippets: ['FATAL: remaining connection slots are reserved for superuser'],
                deploymentTimestamps: ['2026-12-04T08:10:00Z (rev-2026.12)'],
                runbookReferences: ['runbooks/postgres-pool-exhaustion.md'],
              },
              confidence: 0.92,
              confidenceExplanation:
                'Error onset matches rev-2026.12 rollout timestamp (08:10Z) and logs confirm Postgres slot exhaustion.',
              suggestedRemediation: 'Roll back payments-api to rev-2026.11 and cap pool max=20.',
            },
          ],
          humanReadableSummary:
            'Top root cause (92% confidence): rev-2026.12 leaked Postgres connections at 08:10Z. Approve rollback to rev-2026.11.',
        }),
        provider: 'mock',
        model: request.config?.model ?? 'mock',
        usage: { inputTokens: 150, outputTokens: 110, totalTokens: 260 },
        durationMs: 14,
      }),
    };

    const analyzer = new RootCauseAnalyzer({
      llmProvider: rcaProvider,
      observability,
      stepRecorder,
      benchmarkStore,
    });

    const result = await analyzer.analyze({
      executionId: 'exec-rca-1',
      incidentId: 'inc-rca-1',
      organizationId: 'org-rca-1',
      agentId: 'agent-rca-1',
      title: 'Payments API outage',
      description: '500 errors on /charge endpoint',
      severity: 'critical',
      investigation: createSampleInvestigationResult(),
      modelConfig: { model: 'mock' },
    });

    // Ranked descending by confidence
    expect(result.hypotheses).toHaveLength(2);
    expect(result.hypotheses[0]?.confidence).toBe(0.92);
    expect(result.hypotheses[1]?.confidence).toBe(0.25);
    expect(result.topHypothesis.cause).toContain('rev-2026.12');
    expect(result.topHypothesis.evidence.logSnippets.length).toBeGreaterThanOrEqual(1);
    expect(result.topHypothesis.evidence.deploymentTimestamps.length).toBeGreaterThanOrEqual(1);
    expect(result.topHypothesis.evidence.runbookReferences.length).toBeGreaterThanOrEqual(1);
    expect(result.topHypothesis.confidenceExplanation.length).toBeGreaterThan(10);
    expect(result.humanReadableSummary).toContain('92%');

    // Stored for evaluation benchmarking and execution_steps
    const benchmark = await benchmarkStore.findByExecutionId('org-rca-1', 'exec-rca-1');
    expect(benchmark?.id).toBe(result.benchmarkRecordId);
    expect(benchmark?.topConfidence).toBe(0.92);

    const steps = await stepRecorder.listStepsByExecution('exec-rca-1');
    expect(steps).toHaveLength(1);
    expect(steps[0]?.stepName).toBe('root_cause_analysis');

    expect(spanSpy).toHaveBeenCalledWith(
      'agent.rca',
      expect.objectContaining({
        agentId: 'agent-rca-1',
        organizationId: 'org-rca-1',
        executionId: 'exec-rca-1',
      }),
      expect.any(Function)
    );
  });

  it('rejects hypotheses lacking evidence or confidence outside [0.0, 1.0]', async () => {
    const invalidRcaProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          hypotheses: [
            {
              cause: 'Unsupported guess',
              evidence: {
                logSnippets: [],
                deploymentTimestamps: [],
                runbookReferences: [],
              },
              confidence: 1.4,
              confidenceExplanation: 'Out of bounds',
              suggestedRemediation: 'Restart everything',
            },
          ],
          humanReadableSummary: 'Summary',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 20, outputTokens: 20, totalTokens: 40 },
        durationMs: 2,
      }),
    };

    const analyzer = new RootCauseAnalyzer({ llmProvider: invalidRcaProvider });
    await expect(
      analyzer.analyze({
        executionId: 'exec-rca-bad',
        incidentId: 'inc-rca-bad',
        organizationId: 'org-rca-1',
        agentId: 'agent-rca-1',
        title: 'Bad RCA payload',
        description: 'Reject out-of-range confidence and empty evidence',
        severity: 'low',
        investigation: createSampleInvestigationResult(),
        modelConfig: { model: 'mock' },
      })
    ).rejects.toThrow('Zod schema validation');
  });
});
