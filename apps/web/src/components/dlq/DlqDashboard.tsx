'use client';

/**
 * @nexus/web - Dead Letter Queue Operations UI Component
 * Phase 35 & Phase 66: Failed Executions Console, Retry/Abort/Escalate Actions & Live API Sync
 */

import { useCallback, useMemo, useState } from 'react';

import { NexusWebApiClient } from '../../lib/api-client';
import { formatApiErrorMessage, useLiveApiSync } from '../../lib/use-live-api-sync';
import { SceneIntro } from '../layout/Studio';
import { LiveSyncStatusBar } from '../ui/LiveSyncStatusBar';

import type { DlqUiEntry, DlqUiMetrics } from './dlq-types';

export interface DlqDashboardProps {
  readonly organizationName: string;
  readonly entries: readonly DlqUiEntry[];
  readonly metrics: DlqUiMetrics;
  readonly apiBaseUrl?: string | undefined;
  readonly autoSync?: boolean | undefined;
  readonly onRetry?: ((id: string) => void) | undefined;
  readonly onAbort?: ((id: string) => void) | undefined;
  readonly onEscalate?: ((id: string) => void) | undefined;
  readonly onExportCsv?: (() => void) | undefined;
}

interface DlqLivePayload {
  readonly entries: readonly DlqUiEntry[];
  readonly metrics: DlqUiMetrics;
}

export function DlqDashboard({
  organizationName,
  entries,
  metrics,
  apiBaseUrl = '/api/v1',
  autoSync = true,
  onRetry,
  onAbort,
  onEscalate,
  onExportCsv,
}: DlqDashboardProps): JSX.Element {
  const client = useMemo(() => new NexusWebApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchDlq = useCallback(
    async (signal: AbortSignal): Promise<DlqLivePayload> => {
      const [listRes, metricsRes] = await Promise.all([
        client.listDlqEntries({}, signal),
        client.getDlqMetrics(signal),
      ]);
      return {
        entries: listRes.items,
        metrics: metricsRes,
      };
    },
    [client]
  );

  const sync = useLiveApiSync<DlqLivePayload>({
    initialData: { entries, metrics },
    fetchData: fetchDlq,
    enabled: autoSync,
  });

  const liveEntries = sync.data.entries;
  const liveMetrics = sync.data.metrics;

  const runDlqAction = async (
    entryId: string,
    action: 'retry' | 'abort' | 'escalate'
  ): Promise<void> => {
    if (action === 'retry' && onRetry !== undefined) {
      onRetry(entryId);
      return;
    }
    if (action === 'abort' && onAbort !== undefined) {
      onAbort(entryId);
      return;
    }
    if (action === 'escalate' && onEscalate !== undefined) {
      onEscalate(entryId);
      return;
    }

    setBusyEntryId(entryId);
    setActionError(null);
    setActionNotice(null);
    try {
      if (action === 'retry') {
        await client.retryDlqEntry(entryId, 'Retried from NEXUS Web DLQ console');
      } else if (action === 'abort') {
        await client.abortDlqEntry(entryId, 'Aborted from NEXUS Web DLQ console');
      } else {
        await client.escalateDlqEntry(entryId, { notes: 'Escalated from NEXUS Web DLQ console' });
      }
      await sync.refresh();
      setActionNotice(`DLQ entry ${entryId} ${action} action completed via live API.`);
    } catch (err: unknown) {
      setActionError(
        `DLQ ${action} failed: ${formatApiErrorMessage(err, 'Live API request failed')}`
      );
    } finally {
      setBusyEntryId(null);
    }
  };

  return (
    <section aria-label="Dead Letter Queue Console">
      <SceneIntro route="dlq">
        <h1>Failed jobs</h1>
        {!organizationName.startsWith('NEXUS ') && <small>{organizationName}</small>}
      </SceneIntro>
      <header>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
          }}
        >
          <div>
            <p>
              Pending: {liveMetrics.pendingCount} / Threshold: {liveMetrics.alertThreshold} · Total
              Entries: {liveMetrics.totalEntries}
            </p>
          </div>
          <LiveSyncStatusBar
            status={sync.status}
            isSyncing={sync.isSyncing}
            lastSyncedAt={sync.lastSyncedAt}
            errorMessage={sync.errorMessage}
            onRefresh={() => {
              void sync.refresh();
            }}
          />
        </div>
        {liveMetrics.alertTriggered ? (
          <div role="alert">
            Org Admin Alert: Pending DLQ queue ({liveMetrics.pendingCount}) exceeds threshold (
            {liveMetrics.alertThreshold}).
          </div>
        ) : null}
        {onExportCsv !== undefined ? (
          <button type="button" onClick={onExportCsv}>
            Export CSV Post-Mortem
          </button>
        ) : (
          <a
            href={`${apiBaseUrl.replace(/\/+$/, '')}/dlq/export`}
            download="nexus-dlq-post-mortem.csv"
            className="nx-action-link"
          >
            Download CSV
          </a>
        )}
      </header>

      {actionError !== null ? <div role="alert">{actionError}</div> : null}
      {actionNotice !== null ? (
        <div role="status" aria-live="polite">
          {actionNotice}
        </div>
      ) : null}

      <section aria-label="DLQ Failure Breakdown">
        <h2>Failure Metrics</h2>
        <div>
          <h3>By Agent</h3>
          <ul>
            {liveMetrics.byAgent.map((item) => (
              <li key={item.key}>
                {item.key}: {item.count} ({Math.round(item.failureShare * 100)}%)
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>By Tool</h3>
          <ul>
            {liveMetrics.byTool.map((item) => (
              <li key={item.key}>
                {item.key}: {item.count} ({Math.round(item.failureShare * 100)}%)
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>By Error Type</h3>
          <ul>
            {liveMetrics.byErrorType.map((item) => (
              <li key={item.key}>
                {item.key}: {item.count} ({Math.round(item.failureShare * 100)}%)
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-label="Failed Executions List">
        <h2>Failed Executions</h2>
        {liveEntries.length === 0 ? (
          <p>No executions in Dead Letter Queue.</p>
        ) : (
          <ul>
            {liveEntries.map((entry) => (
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
                <div role="group" aria-label={`DLQ actions for ${entry.executionId}`}>
                  <button
                    type="button"
                    disabled={busyEntryId === entry.id}
                    onClick={(): void => {
                      void runDlqAction(entry.id, 'retry');
                    }}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    disabled={busyEntryId === entry.id}
                    onClick={(): void => {
                      void runDlqAction(entry.id, 'escalate');
                    }}
                  >
                    Escalate
                  </button>
                  <button
                    type="button"
                    disabled={busyEntryId === entry.id}
                    onClick={(): void => {
                      void runDlqAction(entry.id, 'abort');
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
