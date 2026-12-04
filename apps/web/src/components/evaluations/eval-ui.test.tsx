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

    const emptyHtml = renderToStaticMarkup(<EvaluationsPage />);
    expect(emptyHtml).toContain('No offline evaluation runs executed yet.');
  });
});
