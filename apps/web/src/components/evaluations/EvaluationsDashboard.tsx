/**
 * @nexus/web - Offline & Online Evaluation Dashboard Component
 * Phase 41 & 42: Pass Rate, Regression vs Previous Run, Failed Case Table & Policy/Tool Accuracy
 */

import type { EvalUiReportSummary } from './eval-types';

export interface EvaluationsDashboardProps {
  readonly organizationName: string;
  readonly report?: EvalUiReportSummary | undefined;
  readonly datasetCount?: number | undefined;
}

export function EvaluationsDashboard({
  organizationName,
  report,
  datasetCount = 0,
}: EvaluationsDashboardProps): JSX.Element {
  const passPct = report !== undefined ? Math.round(report.passRate * 1000) / 10 : 0;

  return (
    <section aria-label="Evaluation Quality Center">
      <header>
        <h1>Evaluation Quality Center — {organizationName}</h1>
        <p>Configured Test Cases: {datasetCount}</p>
      </header>

      {report === undefined ? (
        <p>No offline evaluation runs executed yet.</p>
      ) : (
        <div>
          <section aria-label="Evaluation Summary">
            <h2>
              Run Report <code>{report.runId}</code> (Version {report.agentVersionId})
            </h2>
            <p>
              Mode: {report.evaluatorMode} · Pass Rate: <strong>{passPct}%</strong> (
              {report.passedCount}/{report.totalCases}) · Tool Accuracy:{' '}
              {Math.round(report.averageToolAccuracy * 100)}% · Policy Compliance:{' '}
              {Math.round(report.policyComplianceRate * 100)}% · Cost: $
              {report.totalCostUsd.toFixed(4)}
            </p>
            {report.regressionDelta !== null && report.regressionDelta < 0 ? (
              <div role="alert">
                Regression Detected: Pass rate changed by{' '}
                {(report.regressionDelta * 100).toFixed(2)} percentage points vs previous run.
              </div>
            ) : null}
          </section>

          <section aria-label="Failed Evaluation Cases">
            <h2>Failed Cases ({report.failedCount})</h2>
            {report.failedCases.length === 0 ? (
              <p>All {report.totalCases} evaluation cases passed.</p>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="failed-evals-caption"
                style={{ overflow: 'auto', maxInlineSize: '100%' }}
              >
                <table>
                  <caption id="failed-evals-caption">
                    Failed offline evaluation scenarios requiring remediation
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Case ID</th>
                      <th scope="col">Tool Accuracy</th>
                      <th scope="col">Policy Compliant</th>
                      <th scope="col">Duration</th>
                      <th scope="col">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.failedCases.map((fc) => (
                      <tr key={fc.caseId}>
                        <th scope="row">{fc.caseId}</th>
                        <td>{Math.round(fc.toolAccuracy * 100)}%</td>
                        <td>{fc.policyCompliance ? 'Yes' : 'VIOLATION'}</td>
                        <td>{fc.durationMs}ms</td>
                        <td>${fc.costUsd.toFixed(4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
