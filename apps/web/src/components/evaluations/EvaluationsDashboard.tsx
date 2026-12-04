'use client';

/**
 * @nexus/web - Offline & Online Evaluation Center Dashboard Component
 * Phase 41, 42, 44 & 53: Runs list, test case detail inspection (input/expected/actual),
 * 30-day regression SVG chart, failure type grouping (tool/policy/accuracy), side-by-side comparison,
 * manual trigger & JSON/PDF export
 */

import { useState } from 'react';

import { buildPdfDataHref } from '../../lib/pdf-export';
import { NexusBadge, NexusButton, NexusCard } from '../ui/primitives';

import {
  type EvalUiDriftSummary,
  type EvalUiRegressionPoint,
  type EvalUiReportSummary,
  type EvalUiResultItem,
  type EvalUiRunSummaryRow,
  type EvalUiVersionComparison,
  classifyEvalFailureType,
} from './eval-types';

export interface EvaluationsDashboardProps {
  readonly organizationName: string;
  readonly report?: EvalUiReportSummary | undefined;
  readonly datasetCount?: number | undefined;
  readonly drift?: EvalUiDriftSummary | undefined;
  readonly runs?: readonly EvalUiRunSummaryRow[] | undefined;
  readonly regressionHistory30d?: readonly EvalUiRegressionPoint[] | undefined;
  readonly versionComparison?: EvalUiVersionComparison | undefined;
  readonly onTriggerEvaluation?: (() => void) | undefined;
  readonly onExportReport?: ((format: 'pdf' | 'json') => void) | undefined;
}

export function EvaluationsDashboard({
  organizationName,
  report,
  datasetCount = 0,
  drift,
  runs = [],
  regressionHistory30d = [],
  versionComparison,
  onTriggerEvaluation,
  onExportReport,
}: EvaluationsDashboardProps): JSX.Element {
  const [selectedCase, setSelectedCase] = useState<EvalUiResultItem | null>(
    report?.failedCases[0] ?? null
  );
  const [actionStatus, setActionStatus] = useState<string | null>(null);

  const passPct = report !== undefined ? Math.round(report.passRate * 1000) / 10 : 0;

  const failureBuckets: Record<'tool' | 'policy' | 'accuracy', number> = {
    tool: 0,
    policy: 0,
    accuracy: 0,
  };
  for (const fc of report?.failedCases ?? []) {
    failureBuckets[classifyEvalFailureType(fc)] += 1;
  }

  const pdfHref = buildPdfDataHref({
    title: `NEXUS Evaluation Report - ${organizationName}`,
    lines: [
      `Run ID: ${report?.runId ?? 'N/A'}`,
      `Agent Version: ${report?.agentVersionId ?? 'N/A'}`,
      `Pass Rate: ${passPct}% (${report?.passedCount ?? 0}/${report?.totalCases ?? 0})`,
      `Failures by Type: tool=${failureBuckets.tool}, policy=${failureBuckets.policy}, accuracy=${failureBuckets.accuracy}`,
      `Total Cost: $${(report?.totalCostUsd ?? 0).toFixed(4)}`,
    ],
  });

  const jsonHref = `data:application/json;charset=utf-8,${encodeURIComponent(
    JSON.stringify({ report, runs, versionComparison }, null, 2)
  )}`;

  return (
    <section aria-label="Evaluation Quality Center" style={{ display: 'grid', gap: '1.25rem' }}>
      <header
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '1rem',
        }}
      >
        <div>
          <h1>Evaluation Quality Center — {organizationName}</h1>
          <p style={{ color: '#94a3b8' }}>Configured Test Cases: {datasetCount}</p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          <NexusButton
            type="button"
            variant="primary"
            onClick={(): void => {
              onTriggerEvaluation?.();
              setActionStatus('Triggered manual evaluation run against golden dataset.');
            }}
          >
            Run Evaluation
          </NexusButton>
          <a
            href={pdfHref}
            download="nexus-evaluation-report.pdf"
            onClick={(): void => {
              onExportReport?.('pdf');
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              minBlockSize: '44px',
              padding: '0.5rem 0.9rem',
              borderRadius: '0.5rem',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              color: '#f8fafc',
              textDecoration: 'none',
            }}
          >
            Download Evaluation PDF
          </a>
          <a
            href={jsonHref}
            download="nexus-evaluation-report.json"
            onClick={(): void => {
              onExportReport?.('json');
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              minBlockSize: '44px',
              padding: '0.5rem 0.9rem',
              borderRadius: '0.5rem',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              color: '#f8fafc',
              textDecoration: 'none',
            }}
          >
            Download Evaluation JSON
          </a>
        </div>
      </header>

      {actionStatus !== null ? (
        <div role="status" aria-live="polite" style={{ color: '#6ee7b7' }}>
          {actionStatus}
        </div>
      ) : null}

      {runs.length > 0 ? (
        <NexusCard title={`Evaluation Runs (${runs.length})`}>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="eval-runs-caption"
            className="nexus-table-region nexus-responsive-table"
          >
            <table>
              <caption id="eval-runs-caption">
                Historical evaluation runs with pass rate, duration, and agent version
              </caption>
              <thead>
                <tr>
                  <th scope="col">Run ID</th>
                  <th scope="col">Agent Version</th>
                  <th scope="col">Pass Rate</th>
                  <th scope="col">Duration</th>
                  <th scope="col">Cases</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.runId}>
                    <th scope="row">{run.runId}</th>
                    <td data-label="Version">{run.agentVersionId}</td>
                    <td data-label="Pass Rate">{(run.passRate * 100).toFixed(1)}%</td>
                    <td data-label="Duration">{run.totalDurationMs}ms</td>
                    <td data-label="Cases">
                      {run.passedCount}/{run.totalCases}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </NexusCard>
      ) : null}

      {regressionHistory30d.length > 0 ? (
        <NexusCard title="30-Day Regression Chart (Pass Rate %)">
          <svg
            width={520}
            height={160}
            viewBox="0 0 520 160"
            role="img"
            aria-label="Evaluation pass rate trend over the last 30 days"
            style={{ maxInlineSize: '100%', height: 'auto' }}
          >
            <polyline
              fill="none"
              stroke="#38bdf8"
              strokeWidth={3}
              points={regressionHistory30d
                .map((pt, idx) => {
                  const denom = Math.max(1, regressionHistory30d.length - 1);
                  const x = 28 + (idx / denom) * 460;
                  const y = 135 - Math.min(100, Math.max(0, pt.passRatePct));
                  return `${x},${y}`;
                })
                .join(' ')}
            />
            {regressionHistory30d.map((pt, idx) => {
              const denom = Math.max(1, regressionHistory30d.length - 1);
              const x = 28 + (idx / denom) * 460;
              const y = 135 - Math.min(100, Math.max(0, pt.passRatePct));
              return (
                <g key={pt.dayLabel}>
                  <circle cx={x} cy={y} r={4} fill="#34d399" />
                  <text x={x} y={152} fontSize={10} fill="#94a3b8" textAnchor="middle">
                    {pt.dayLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </NexusCard>
      ) : null}

      {versionComparison !== undefined ? (
        <NexusCard title="Compare Versions (Side-by-Side)">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.25rem' }}>
            <div>
              <strong>Baseline ({versionComparison.baselineVersion}):</strong>{' '}
              {versionComparison.baselinePassRatePct.toFixed(1)}% ·{' '}
              {versionComparison.baselineLatencyMs}ms
            </div>
            <div>
              <strong>Candidate ({versionComparison.candidateVersion}):</strong>{' '}
              {versionComparison.candidatePassRatePct.toFixed(1)}% ·{' '}
              {versionComparison.candidateLatencyMs}ms
            </div>
            <div>
              <NexusBadge
                variant={
                  versionComparison.candidatePassRatePct >= versionComparison.baselinePassRatePct
                    ? 'success'
                    : 'danger'
                }
              >
                Delta:{' '}
                {(
                  versionComparison.candidatePassRatePct - versionComparison.baselinePassRatePct
                ).toFixed(1)}
                pp
              </NexusBadge>
            </div>
          </div>
        </NexusCard>
      ) : null}

      {report === undefined ? (
        <p>No offline evaluation runs executed yet.</p>
      ) : (
        <div style={{ display: 'grid', gap: '1rem' }}>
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
            <p>
              Failure Analysis Breakdown — Tool: <strong>{failureBuckets.tool}</strong> · Policy:{' '}
              <strong>{failureBuckets.policy}</strong> · Accuracy:{' '}
              <strong>{failureBuckets.accuracy}</strong>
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
                      <th scope="col">Failure Type</th>
                      <th scope="col">Tool Accuracy</th>
                      <th scope="col">Policy Compliant</th>
                      <th scope="col">Duration</th>
                      <th scope="col">Cost</th>
                      <th scope="col">Inspect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.failedCases.map((fc) => (
                      <tr key={fc.caseId}>
                        <th scope="row">{fc.caseId}</th>
                        <td>{classifyEvalFailureType(fc)}</td>
                        <td>{Math.round(fc.toolAccuracy * 100)}%</td>
                        <td>{fc.policyCompliance ? 'Yes' : 'VIOLATION'}</td>
                        <td>{fc.durationMs}ms</td>
                        <td>${fc.costUsd.toFixed(4)}</td>
                        <td>
                          <button
                            type="button"
                            onClick={(): void => {
                              setSelectedCase(fc);
                            }}
                          >
                            Inspect Case
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {selectedCase !== null ? (
            <NexusCard title={`Test Case Details — ${selectedCase.caseId}`}>
              <p>
                Status: <strong>{selectedCase.passed ? 'PASS' : 'FAIL'}</strong> · Type:{' '}
                <strong>{classifyEvalFailureType(selectedCase)}</strong>
              </p>
              <div>
                <strong>Input:</strong> {selectedCase.inputSummary ?? 'Incident payload context'}
              </div>
              <div>
                <strong>Expected Output:</strong>{' '}
                {selectedCase.expectedSummary ?? 'Valid policy-compliant tool sequence'}
              </div>
              <div>
                <strong>Actual Output:</strong>{' '}
                {selectedCase.actualSummary ??
                  `ToolAccuracy=${Math.round(selectedCase.toolAccuracy * 100)}%, Policy=${selectedCase.policyCompliance ? 'OK' : 'VIOLATION'}`}
              </div>
            </NexusCard>
          ) : null}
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
