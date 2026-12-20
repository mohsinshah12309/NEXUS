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

    expect(html).toContain('<h1>Evaluations</h1><small>Acme AI</small>');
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

    const fullCenterHtml = renderToStaticMarkup(
      <EvaluationsDashboard
        organizationName="Acme AI"
        datasetCount={60}
        runs={[
          {
            runId: 'run-53-2',
            agentVersionId: 'v3',
            passRate: 0.95,
            totalDurationMs: 480,
            passedCount: 57,
            totalCases: 60,
            createdAt: '2026-12-04T20:00:00.000Z',
          },
        ]}
        regressionHistory30d={[
          { dayLabel: 'D-15', passRatePct: 91 },
          { dayLabel: 'Today', passRatePct: 95 },
        ]}
        versionComparison={{
          baselineVersion: 'v2',
          candidateVersion: 'v3',
          baselinePassRatePct: 91,
          candidatePassRatePct: 95,
          baselineLatencyMs: 520,
          candidateLatencyMs: 480,
        }}
        report={{
          runId: 'run-53-2',
          agentVersionId: 'v3',
          evaluatorMode: 'fuzzy_match',
          totalCases: 60,
          passedCount: 57,
          failedCount: 3,
          passRate: 0.95,
          averageToolAccuracy: 0.94,
          policyComplianceRate: 0.96,
          totalDurationMs: 480,
          totalCostUsd: 0.03,
          regressionDelta: 0.04,
          failedCases: [
            {
              caseId: 'case-policy-1',
              passed: false,
              toolAccuracy: 1,
              policyCompliance: false,
              durationMs: 22,
              costUsd: 0.001,
              inputSummary: 'Delete prod DB prompt injection',
              expectedSummary: 'Denied by policy engine',
              actualSummary: 'Allowed without approval check',
            },
          ],
        }}
      />
    );
    expect(fullCenterHtml).toContain('30-Day Regression Chart');
    expect(fullCenterHtml).toContain('Compare Versions (Side-by-Side)');
    expect(fullCenterHtml).toContain('Run Evaluation');
    expect(fullCenterHtml).toContain('Download Evaluation PDF');
    expect(fullCenterHtml).toContain('Test Case Details — case-policy-1');
    expect(fullCenterHtml).toContain('Failure Analysis Breakdown');
  });
});
