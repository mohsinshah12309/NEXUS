import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import EvaluationsPage from '../../app/evaluations/page';

import { EvaluationsDashboard } from './EvaluationsDashboard';

describe('Phase 41 Evaluation Quality Center UI unit tests', () => {
  it('renders pass rate, regression alert banner, failed case breakdown & empty fallback', () => {
    const html = renderToStaticMarkup(
      <EvaluationsDashboard
        organizationName="Acme AI"
        datasetCount={52}
        report={{
          runId: 'run-41-1',
          agentVersionId: 'agent-v2',
          evaluatorMode: 'fuzzy_match',
          totalCases: 52,
          passedCount: 50,
          failedCount: 2,
          passRate: 0.9615,
          averageToolAccuracy: 0.98,
          policyComplianceRate: 0.9808,
          totalDurationMs: 650,
          totalCostUsd: 0.026,
          regressionDelta: -0.0385,
          failedCases: [
            {
              caseId: 'baseline-incident-case-03',
              passed: false,
              toolAccuracy: 0,
              policyCompliance: false,
              durationMs: 25,
              costUsd: 0.002,
            },
          ],
        }}
      />
    );

    expect(html).toContain('Evaluation Quality Center — Acme AI');
    expect(html).toContain('Configured Test Cases: 52');
    expect(html).toContain('96.2%');
    expect(html).toContain('Regression Detected');
    expect(html).toContain('baseline-incident-case-03');
    expect(html).toContain('VIOLATION');

    const withDrift = renderToStaticMarkup(
      <EvaluationsDashboard
        organizationName="Acme AI"
        datasetCount={60}
        drift={{
          agentId: 'agent-triage-1',
          paused: true,
          sampleRate: 0.1,
          currentTaskCompletionRate: 0.72,
          previousTaskCompletionRate: 0.96,
          taskSuccessDelta: -0.24,
          driftAlertTriggered: true,
          alertMessage: 'Task completion dropped 24.00 percentage points week-over-week.',
          trends: [
            {
              period: '2026-12-04',
              sampleCount: 5,
              taskCompletionRate: 0.72,
              toolAccuracy: 0.85,
              policyComplianceRate: 1,
              averageLatencyMs: 390,
              averageCostUsd: 0.0025,
            },
          ],
        }}
      />
    );
    expect(withDrift).toContain('AUTO-PAUSED ON DRIFT');
    expect(withDrift).toContain('Task completion dropped 24.00 percentage points');

    const emptyHtml = renderToStaticMarkup(<EvaluationsPage />);
    expect(emptyHtml).toContain('No offline evaluation runs executed yet.');
  });
});
