/**
 * @nexus/web - Offline & Online Evaluation Dashboard Component
 * Phase 41 & 42: Pass Rate, Regression vs Previous Run, Failed Case Table & Policy/Tool Accuracy
 */

import type { EvalUiDriftSummary, EvalUiReportSummary } from './eval-types';

export interface EvaluationsDashboardProps {
  readonly organizationName: string;
  readonly report?: EvalUiReportSummary | undefined;
  readonly datasetCount?: number | undefined;
  readonly drift?: EvalUiDriftSummary | undefined;
}

export function EvaluationsDashboard({
  organizationName,
  report,
  datasetCount = 0,
  drift,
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

      {drift !== undefined ? (
        <section aria-label="Online Evaluation & Drift Trends">
          <h2>Online Quality &amp; Weekly Drift Monitor ({drift.agentId})</h2>
          <p>
            Sampling: {Math.round(drift.sampleRate * 100)}% · Current Week Task Success:{' '}
            <strong>{(drift.currentTaskCompletionRate * 100).toFixed(1)}%</strong> · Previous Week:{' '}
            {(drift.previousTaskCompletionRate * 100).toFixed(1)}% · Status:{' '}
            <strong>{drift.paused ? 'AUTO-PAUSED ON DRIFT' : 'ACTIVE'}</strong>
          </p>
          {drift.driftAlertTriggered && drift.alertMessage !== null ? (
            <div role="alert">{drift.alertMessage}</div>
          ) : null}
          {drift.trends.length > 0 ? (
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="drift-trends-caption"
              style={{ overflow: 'auto', maxInlineSize: '100%' }}
            >
              <table>
                <caption id="drift-trends-caption">
                  Daily sampled online quality, tool accuracy, policy compliance, latency &amp; cost
                  trend
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Samples</th>
                    <th scope="col">Task Success</th>
                    <th scope="col">Tool Accuracy</th>
                    <th scope="col">Policy Compliance</th>
                    <th scope="col">Avg Latency</th>
                    <th scope="col">Avg Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {drift.trends.map((t) => (
                    <tr key={t.period}>
                      <th scope="row">{t.period}</th>
                      <td>{t.sampleCount}</td>
                      <td>{(t.taskCompletionRate * 100).toFixed(1)}%</td>
                      <td>{(t.toolAccuracy * 100).toFixed(1)}%</td>
                      <td>{(t.policyComplianceRate * 100).toFixed(1)}%</td>
                      <td>{t.averageLatencyMs}ms</td>
                      <td>${t.averageCostUsd.toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}
