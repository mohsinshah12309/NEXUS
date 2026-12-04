'use client';

/**
 * @nexus/web - Dead Letter Queue Operations UI Component
 * Phase 35: Failed Executions Console, Retry/Abort/Escalate Actions, Metrics & Post-Mortem Export
 */

import type { DlqUiEntry, DlqUiMetrics } from './dlq-types';

export interface DlqDashboardProps {
  readonly organizationName: string;
  readonly entries: readonly DlqUiEntry[];
  readonly metrics: DlqUiMetrics;
  readonly onRetry?: ((id: string) => void) | undefined;
  readonly onAbort?: ((id: string) => void) | undefined;
  readonly onEscalate?: ((id: string) => void) | undefined;
  readonly onExportCsv?: (() => void) | undefined;
}

export function DlqDashboard({
  organizationName,
  entries,
  metrics,
  onRetry,
  onAbort,
  onEscalate,
  onExportCsv,
}: DlqDashboardProps): JSX.Element {
  return (
    <section aria-label="Dead Letter Queue Console">
      <header>
        <h1>Dead Letter Queue — {organizationName}</h1>
        <p>
          Pending: {metrics.pendingCount} / Threshold: {metrics.alertThreshold} · Total Entries:{' '}
          {metrics.totalEntries}
        </p>
        {metrics.alertTriggered ? (
          <div role="alert">
            Org Admin Alert: Pending DLQ queue ({metrics.pendingCount}) exceeds threshold (
            {metrics.alertThreshold}).
          </div>
        ) : null}
        {onExportCsv !== undefined ? (
          <button type="button" onClick={onExportCsv}>
            Export CSV Post-Mortem
          </button>
        ) : (
          <span>CSV Export: GET /api/v1/dlq/export</span>
        )}
      </header>

      <section aria-label="DLQ Failure Breakdown">
        <h2>Failure Metrics</h2>
        <div>
          <h3>By Agent</h3>
          <ul>
            {metrics.byAgent.map((item) => (
              <li key={item.key}>
                {item.key}: {item.count} ({Math.round(item.failureShare * 100)}%)
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>By Tool</h3>
          <ul>
            {metrics.byTool.map((item) => (
              <li key={item.key}>
                {item.key}: {item.count} ({Math.round(item.failureShare * 100)}%)
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>By Error Type</h3>
          <ul>
            {metrics.byErrorType.map((item) => (
              <li key={item.key}>
                {item.key}: {item.count} ({Math.round(item.failureShare * 100)}%)
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-label="Failed Executions List">
        <h2>Failed Executions</h2>
        {entries.length === 0 ? (
          <p>No executions in Dead Letter Queue.</p>
        ) : (
          <ul>
            {entries.map((entry) => (
              <li key={entry.id} data-dlq-status={entry.resolutionStatus}>
                <div>
                  <strong>Execution {entry.executionId}</strong> [{entry.resolutionStatus}] ·{' '}
                  {entry.errorType} · Retries {entry.retryCount}/{entry.maxRetries}
                </div>
                <p>{entry.failureReason}</p>
                <p>
                  Agent: {entry.agentId ?? 'unassigned'} · Tool: {entry.toolId ?? 'none'} · Failed:{' '}
                  {entry.failedAt}
                  {entry.escalatedTo !== null ? ` · Escalated to: ${entry.escalatedTo}` : ''}
                </p>
                <div>
                  <button
                    type="button"
                    onClick={(): void => {
                      onRetry?.(entry.id);
                    }}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={(): void => {
                      onEscalate?.(entry.id);
                    }}
                  >
                    Escalate
                  </button>
                  <button
                    type="button"
                    onClick={(): void => {
                      onAbort?.(entry.id);
                    }}
                  >
                    Abort
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
