'use client';

/**
 * @nexus/web - Offline & Online Evaluation Center Dashboard Component
 * Phase 41, 42, 44, 53 & 66: Live runs, baseline suite trigger, regression chart, failure breakdown & export
 */

import { useCallback, useMemo, useState } from 'react';

import { type ApiOfflineEvaluationReport, NexusWebApiClient } from '../../lib/api-client';
import { buildPdfDataHref } from '../../lib/pdf-export';
import { formatApiErrorMessage, useLiveApiSync } from '../../lib/use-live-api-sync';
import { SceneIntro } from '../layout/Studio';
import { LiveSyncStatusBar } from '../ui/LiveSyncStatusBar';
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
import { PublishedBenchmark } from './PublishedBenchmark';

export interface EvaluationsDashboardProps {
  readonly organizationName: string;
  readonly report?: EvalUiReportSummary | undefined;
  readonly datasetCount?: number | undefined;
  readonly drift?: EvalUiDriftSummary | undefined;
  readonly runs?: readonly EvalUiRunSummaryRow[] | undefined;
  readonly regressionHistory30d?: readonly EvalUiRegressionPoint[] | undefined;
  readonly versionComparison?: EvalUiVersionComparison | undefined;
  readonly apiBaseUrl?: string | undefined;
  readonly autoSync?: boolean | undefined;
  readonly onTriggerEvaluation?: (() => void) | undefined;
  readonly onExportReport?: ((format: 'pdf' | 'json') => void) | undefined;
}

interface EvalLivePayload {
  readonly report?: EvalUiReportSummary | undefined;
  readonly datasetCount: number;
  readonly runs: readonly EvalUiRunSummaryRow[];
}

function summarizeEvalPayload(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

export function mapApiEvalReportToUi(apiReport: ApiOfflineEvaluationReport): EvalUiReportSummary {
  return {
    runId: apiReport.runId,
    agentVersionId: apiReport.agentVersionId,
    evaluatorMode: apiReport.evaluatorMode,
    totalCases: apiReport.totalCases,
    passedCount: apiReport.passedCount,
    failedCount: apiReport.failedCount,
    passRate: apiReport.passRate,
    averageToolAccuracy: apiReport.averageToolAccuracy,
    policyComplianceRate: apiReport.policyComplianceRate,
    totalDurationMs: apiReport.totalDurationMs,
    totalCostUsd: apiReport.totalCostUsd,
    regressionDelta: apiReport.regressionDelta,
    failedCases: apiReport.failedCases.map((fc) => ({
      caseId: fc.caseId,
      passed: fc.passed,
      toolAccuracy: fc.toolAccuracy,
      policyCompliance: fc.policyCompliance,
      durationMs: fc.durationMs,
      costUsd: fc.costUsd,
      expectedSummary: summarizeEvalPayload(fc.expectedOutput),
      actualSummary: summarizeEvalPayload(fc.actualOutput),
    })),
  };
}

function mapApiEvalRunToRow(apiReport: ApiOfflineEvaluationReport): EvalUiRunSummaryRow {
  return {
    runId: apiReport.runId,
    agentVersionId: apiReport.agentVersionId,
    passRate: apiReport.passRate,
    totalDurationMs: apiReport.totalDurationMs,
    passedCount: apiReport.passedCount,
    totalCases: apiReport.totalCases,
    createdAt: apiReport.startedAt,
  };
}

export function EvaluationsDashboard({
  organizationName,
  report,
  datasetCount = 0,
  drift,
  runs = [],
  regressionHistory30d = [],
  versionComparison,
  apiBaseUrl = '/api/v1',
  autoSync = true,
  onTriggerEvaluation,
  onExportReport,
}: EvaluationsDashboardProps): JSX.Element {
  const client = useMemo(() => new NexusWebApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const [selectedCase, setSelectedCase] = useState<EvalUiResultItem | null>(
    report?.failedCases[0] ?? null
  );
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [triggering, setTriggering] = useState(false);

  const fetchEvaluations = useCallback(
    async (signal: AbortSignal): Promise<EvalLivePayload> => {
      const [runsRes, casesRes] = await Promise.all([
        client.listEvaluationRuns(undefined, signal),
        client.listEvaluationCases(signal),
      ]);
      const mappedRuns = runsRes.items.map(mapApiEvalRunToRow);
      const latestApiReport = runsRes.items[0];
      return {
        report: latestApiReport !== undefined ? mapApiEvalReportToUi(latestApiReport) : undefined,
        datasetCount: casesRes.items.length,
        runs: mappedRuns,
      };
    },
    [client]
  );

  const sync = useLiveApiSync<EvalLivePayload>({
    initialData: { report, datasetCount, runs },
    fetchData: fetchEvaluations,
    enabled: autoSync,
  });

  const liveReport = sync.data.report;
  const liveDatasetCount = sync.data.datasetCount;
  const liveRuns = sync.data.runs;

  const passPct = liveReport !== undefined ? Math.round(liveReport.passRate * 1000) / 10 : 0;

  const failureBuckets: Record<'tool' | 'policy' | 'accuracy', number> = {
    tool: 0,
    policy: 0,
    accuracy: 0,
  };
  for (const fc of liveReport?.failedCases ?? []) {
    failureBuckets[classifyEvalFailureType(fc)] += 1;
  }

  const pdfHref = buildPdfDataHref({
    title: `NEXUS Evaluation Report - ${organizationName}`,
    lines: [
      `Run ID: ${liveReport?.runId ?? 'N/A'}`,
      `Agent Version: ${liveReport?.agentVersionId ?? 'N/A'}`,
      `Pass Rate: ${passPct}% (${liveReport?.passedCount ?? 0}/${liveReport?.totalCases ?? 0})`,
      `Failures by Type: tool=${failureBuckets.tool}, policy=${failureBuckets.policy}, accuracy=${failureBuckets.accuracy}`,
      `Total Cost: $${(liveReport?.totalCostUsd ?? 0).toFixed(4)}`,
    ],
  });

  const jsonHref = `data:application/json;charset=utf-8,${encodeURIComponent(
    JSON.stringify({ report: liveReport, runs: liveRuns, versionComparison }, null, 2)
  )}`;

  const handleTriggerEvaluation = async (): Promise<void> => {
    if (onTriggerEvaluation !== undefined) {
      onTriggerEvaluation();
      setActionError(null);
      setActionStatus('Triggered manual evaluation run against golden dataset.');
      return;
    }

    setTriggering(true);
    setActionError(null);
    setActionStatus(null);
    try {
      const targetVersion = liveReport?.agentVersionId ?? 'baseline-agent-v1';
      const created = await client.runOfflineEvaluation({
        agentVersionId: targetVersion,
        evaluatorMode: 'fuzzy_match',
        includeBaselineSuite: true,
      });
      const mappedReport = mapApiEvalReportToUi(created);
      const mappedRow = mapApiEvalRunToRow(created);
      sync.setLiveData((prev) => ({
        report: mappedReport,
        datasetCount: prev.datasetCount,
        runs: [mappedRow, ...prev.runs.filter((r) => r.runId !== mappedRow.runId)],
      }));
      if (mappedReport.failedCases[0] !== undefined) {
        setSelectedCase(mappedReport.failedCases[0]);
      }
      setActionStatus(
        `Completed offline evaluation run ${created.runId}: ${(created.passRate * 100).toFixed(1)}% pass rate.`
      );
    } catch (err: unknown) {
      setActionError(
        `Evaluation run failed: ${formatApiErrorMessage(err, 'Live API request failed')}`
      );
    } finally {
      setTriggering(false);
    }
  };

  return (
    <section aria-label="Evaluation Quality Center" style={{ display: 'grid', gap: '1.25rem' }}>
      <SceneIntro route="evaluations">
        <h1>Evaluations</h1>
        {!organizationName.startsWith('NEXUS ') && <small>{organizationName}</small>}
      </SceneIntro>
      <PublishedBenchmark />
      <p>
        Workspace evaluation reports are stored separately. A report with
        EVALUATION_EXECUTOR_NOT_CONFIGURED indicates the workspace has no connected executor.
      </p>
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
          <p className="nx-muted">Configured Test Cases: {liveDatasetCount}</p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
          <LiveSyncStatusBar
            status={sync.status}
            isSyncing={sync.isSyncing}
            lastSyncedAt={sync.lastSyncedAt}
            errorMessage={sync.errorMessage}
            onRefresh={() => {
              void sync.refresh();
            }}
          />
          <NexusButton
            type="button"
            variant="primary"
            disabled={triggering}
            onClick={(): void => {
              void handleTriggerEvaluation();
            }}
          >
            {triggering ? 'Running...' : 'Run Evaluation'}
          </NexusButton>
          <a
            href={pdfHref}
            download="nexus-evaluation-report.pdf"
            onClick={(): void => {
              onExportReport?.('pdf');
            }}
            className="nx-action-link"
          >
            Download Evaluation PDF
          </a>
          <a
            href={jsonHref}
            download="nexus-evaluation-report.json"
            onClick={(): void => {
              onExportReport?.('json');
            }}
            className="nx-action-link"
          >
            Download Evaluation JSON
          </a>
        </div>
      </header>

      {actionError !== null ? <div role="alert">{actionError}</div> : null}

      {actionStatus !== null ? (
        <div role="status" aria-live="polite">
          {actionStatus}
        </div>
      ) : null}

      {liveRuns.length > 0 ? (
        <NexusCard title={`Evaluation Runs (${liveRuns.length})`}>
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
                {liveRuns.map((run) => (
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
              stroke="var(--nx-accent)"
              strokeWidth={2.5}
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
                  <circle cx={x} cy={y} r={4} fill="var(--nx-signal)" />
                  <text
                    x={x}
                    y={152}
                    fontSize={10}
                    fill="var(--nx-ink-muted)"
                    fontFamily="var(--nx-font-mono)"
                    textAnchor="middle"
                  >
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

      {liveReport === undefined ? (
        <p>No offline evaluation runs executed yet.</p>
      ) : (
        <div style={{ display: 'grid', gap: '1rem' }}>
          <section aria-label="Evaluation Summary">
            <h2>
              Run Report <code>{liveReport.runId}</code> (Version {liveReport.agentVersionId})
            </h2>
            <p>
              Mode: {liveReport.evaluatorMode} · Pass Rate: <strong>{passPct}%</strong> (
              {liveReport.passedCount}/{liveReport.totalCases}) · Tool Accuracy:{' '}
              {Math.round(liveReport.averageToolAccuracy * 100)}% · Policy Compliance:{' '}
              {Math.round(liveReport.policyComplianceRate * 100)}% · Cost: $
              {liveReport.totalCostUsd.toFixed(4)}
            </p>
            <p>
              Failure Analysis Breakdown — Tool: <strong>{failureBuckets.tool}</strong> · Policy:{' '}
              <strong>{failureBuckets.policy}</strong> · Accuracy:{' '}
              <strong>{failureBuckets.accuracy}</strong>
            </p>
            {liveReport.regressionDelta !== null && liveReport.regressionDelta < 0 ? (
              <div role="alert">
                Regression Detected: Pass rate changed by{' '}
                {(liveReport.regressionDelta * 100).toFixed(2)} percentage points vs previous run.
              </div>
            ) : null}
          </section>

          <section aria-label="Failed Evaluation Cases">
            <h2>Failed Cases ({liveReport.failedCount})</h2>
            {liveReport.failedCases.length === 0 ? (
              <p>All {liveReport.totalCases} evaluation cases passed.</p>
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
                    {liveReport.failedCases.map((fc) => (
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
