'use client';

/**
 * @nexus/web - Distributed Trace Waterfall & Visual Trace Inspector UI
 * Phase 37, 51 & 66: Live trace JSON fetch, horizontal waterfall, span drawer, grouping & comparison
 */

import { useCallback, useMemo, useState } from 'react';

import { NexusWebApiClient } from '../../lib/api-client';
import { useLiveApiSync } from '../../lib/use-live-api-sync';
import { ExecutionUsage } from '../costs/ExecutionUsage';
import { SceneIntro } from '../layout/Studio';
import { LiveSyncStatusBar } from '../ui/LiveSyncStatusBar';

import {
  type TraceUiReport,
  type TraceUiSpanGroupBy,
  type TraceUiWaterfallSpan,
  formatTraceDuration,
} from './trace-types';

export interface TraceSearchFilterState {
  readonly executionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly error?: string | undefined;
  readonly spanName?: string | undefined;
  readonly status?: 'ALL' | 'OK' | 'ERROR' | undefined;
  readonly minDurationMs?: number | undefined;
}

export interface TraceWaterfallProps {
  readonly report: TraceUiReport;
  readonly compareReport?: TraceUiReport | undefined;
  readonly filters?: TraceSearchFilterState | undefined;
  readonly groupBy?: TraceUiSpanGroupBy | undefined;
  readonly selectedSpanId?: string | undefined;
  readonly apiBaseUrl?: string | undefined;
  readonly autoSync?: boolean | undefined;
  readonly onSearchSubmit?: ((filters: TraceSearchFilterState) => void) | undefined;
  readonly onExportJson?: ((traceId: string) => void) | undefined;
}

function resolveSpanAnnotation(
  span: TraceUiWaterfallSpan,
  report: TraceUiReport
): 'Approval Point' | 'Compensation Point' | null {
  if (span.annotation === 'approval_point' || span.category === 'approval') {
    return 'Approval Point';
  }
  if (
    span.annotation === 'compensation_point' ||
    span.name.toLowerCase().includes('compensat') ||
    report.spanLinks.some(
      (link) =>
        (link.sourceSpanId === span.spanId || link.linkedSpanId === span.spanId) &&
        link.relationship === 'compensation_for'
    )
  ) {
    return 'Compensation Point';
  }
  if (
    report.spanLinks.some(
      (link) => link.sourceSpanId === span.spanId && link.relationship === 'approval_to_execution'
    )
  ) {
    return 'Approval Point';
  }
  return null;
}

function resolveGroupKey(span: TraceUiWaterfallSpan, groupBy: TraceUiSpanGroupBy): string {
  switch (groupBy) {
    case 'agent':
      return `Agent: ${span.agentId ?? 'system'}`;
    case 'tool':
      return `Tool: ${span.toolId ?? 'non-tool'}`;
    case 'phase':
      return `Phase: ${span.category}`;
    case 'none':
    default:
      return 'All Spans';
  }
}

export function TraceWaterfall({
  report,
  compareReport,
  filters = {},
  groupBy: initialGroupBy = 'none',
  selectedSpanId: initialSelectedSpanId,
  apiBaseUrl = '/api/v1',
  autoSync = true,
  onSearchSubmit,
  onExportJson,
}: TraceWaterfallProps): JSX.Element {
  const client = useMemo(() => new NexusWebApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const [groupBy, setGroupBy] = useState<TraceUiSpanGroupBy>(initialGroupBy);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(
    initialSelectedSpanId ?? report.spans[0]?.spanId ?? null
  );

  const targetExecutionId = report.executionId ?? report.traceId;

  const fetchTrace = useCallback(
    async (signal: AbortSignal): Promise<TraceUiReport> => {
      let resolvedId = targetExecutionId;
      if (resolvedId === 'latest') {
        const searchRes = await client.searchExecutions({ page: 1, limit: 1 }, signal);
        const latestItem = searchRes.items[0];
        if (latestItem === undefined) {
          const { items } = await client.request<{
            items: Array<{ executionId: string | null; workflowTriggerStatus: string }>;
          }>('/incidents', { signal });
          const incident = items.find(
            (i) => i.workflowTriggerStatus === 'triggered' && i.executionId !== null
          );
          if (typeof incident?.executionId !== 'string') return report;
          resolvedId = incident.executionId;
        } else {
          resolvedId = latestItem.id;
        }
      }
      const exported = await client.getExecutionTrace(resolvedId, signal);
      return exported.report;
    },
    [client, report, targetExecutionId]
  );

  const sync = useLiveApiSync<TraceUiReport>({
    initialData: report,
    fetchData: fetchTrace,
    enabled: autoSync,
  });

  const liveReport = sync.data;

  const queryLowerError = filters.error?.trim().toLowerCase() ?? '';
  const querySpanName = filters.spanName?.trim().toLowerCase() ?? '';
  const visibleSpans = liveReport.spans.filter((span) => {
    if (
      filters.executionId !== undefined &&
      filters.executionId.length > 0 &&
      span.executionId !== filters.executionId
    ) {
      return false;
    }
    if (
      filters.agentId !== undefined &&
      filters.agentId.length > 0 &&
      span.agentId !== filters.agentId
    ) {
      return false;
    }
    if (
      filters.status !== undefined &&
      filters.status !== 'ALL' &&
      span.status !== filters.status
    ) {
      return false;
    }
    if (filters.minDurationMs !== undefined && span.durationMs < filters.minDurationMs) {
      return false;
    }
    if (querySpanName.length > 0 && !span.name.toLowerCase().includes(querySpanName)) {
      return false;
    }
    if (queryLowerError.length > 0) {
      const errorMatch =
        span.status === 'ERROR' &&
        (span.errorMessage?.toLowerCase().includes(queryLowerError) === true ||
          span.name.toLowerCase().includes(queryLowerError));
      if (!errorMatch) {
        return false;
      }
    }
    return true;
  });

  const groupedSpans = new Map<string, TraceUiWaterfallSpan[]>();
  for (const span of visibleSpans) {
    const key = resolveGroupKey(span, groupBy);
    const list = groupedSpans.get(key) ?? [];
    list.push(span);
    groupedSpans.set(key, list);
  }

  const activeSpan =
    visibleSpans.find((s) => s.spanId === selectedSpanId) ?? visibleSpans[0] ?? undefined;

  const exportUrl = `/api/v1/executions/${encodeURIComponent(
    liveReport.executionId ?? liveReport.traceId
  )}/trace?format=json`;

  return (
    <section
      aria-label="Distributed Execution Trace Waterfall"
      style={{ display: 'grid', gap: '1rem' }}
    >
      <SceneIntro route="traces">
        <h1>Trace Inspector</h1>
        <small>{liveReport.executionId ?? liveReport.traceId}</small>
      </SceneIntro>
      {liveReport.spans.some(
        (span) => span.attributes['nexus.evidence.source'] === 'incident_receipts'
      ) ? (
        <p>
          Incident timeline from persisted workflow and approval timestamps. Markers show recorded
          events. Individual activity timings are unavailable for this run.
        </p>
      ) : null}
      {typeof liveReport.executionId === 'string' &&
      /^[0-9a-f-]{36}$/i.test(liveReport.executionId) &&
      sync.status === 'connected' ? (
        <ExecutionUsage key={liveReport.executionId} executionId={liveReport.executionId} />
      ) : null}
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
              Trace ID: <code>{liveReport.traceId}</code> · Total Duration:{' '}
              <strong>{formatTraceDuration(liveReport.totalDurationMs)}</strong> · Median Span:{' '}
              <strong>{formatTraceDuration(liveReport.medianSpanDurationMs)}</strong> · Spans:{' '}
              <strong>{liveReport.spanCount}</strong>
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

        {liveReport.anomalyCount > 0 ? (
          <div role="alert">
            Slow Span Anomaly Detected: {liveReport.anomalyCount} span(s) exceeded{' '}
            {liveReport.anomalyThresholdMultiplier}x median duration (
            {formatTraceDuration(
              liveReport.medianSpanDurationMs * liveReport.anomalyThresholdMultiplier
            )}
            ).
          </div>
        ) : null}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
          {onExportJson !== undefined ? (
            <button
              type="button"
              onClick={(): void => {
                onExportJson(liveReport.traceId);
              }}
            >
              Export Trace JSON
            </button>
          ) : (
            <a href={exportUrl} download={`trace-${liveReport.traceId}.json`}>
              Export Trace JSON
            </a>
          )}

          <div role="group" aria-label="Group spans by" style={{ display: 'flex', gap: '0.35rem' }}>
            {(['none', 'agent', 'tool', 'phase'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={groupBy === mode}
                onClick={(): void => {
                  setGroupBy(mode);
                }}
              >
                Group: {mode}
              </button>
            ))}
          </div>
        </div>
      </header>

      <section aria-label="Trace Search">
        <h2>Search Spans</h2>
        <form
          onSubmit={(event): void => {
            if (onSearchSubmit !== undefined) {
              event.preventDefault();
              onSearchSubmit(filters);
            }
          }}
          style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'flex-end' }}
        >
          <div>
            <label htmlFor="trace-filter-execution">Execution ID</label>
            <input
              id="trace-filter-execution"
              name="executionId"
              type="search"
              defaultValue={filters.executionId ?? ''}
            />
          </div>
          <div>
            <label htmlFor="trace-filter-span">Span Name</label>
            <input
              id="trace-filter-span"
              name="spanName"
              type="search"
              defaultValue={filters.spanName ?? ''}
            />
          </div>
          <div>
            <label htmlFor="trace-filter-agent">Agent ID</label>
            <input
              id="trace-filter-agent"
              name="agentId"
              type="search"
              defaultValue={filters.agentId ?? ''}
            />
          </div>
          <div>
            <label htmlFor="trace-filter-error">Error filter</label>
            <input
              id="trace-filter-error"
              name="error"
              type="search"
              defaultValue={filters.error ?? ''}
            />
          </div>
          <div>
            <label htmlFor="trace-filter-status">Status</label>
            <select id="trace-filter-status" name="status" defaultValue={filters.status ?? 'ALL'}>
              <option value="ALL">All</option>
              <option value="OK">OK</option>
              <option value="ERROR">ERROR</option>
            </select>
          </div>
          <div>
            <label htmlFor="trace-filter-duration">Min Duration (ms)</label>
            <input
              id="trace-filter-duration"
              name="minDurationMs"
              type="text"
              inputMode="numeric"
              defaultValue={
                filters.minDurationMs !== undefined ? String(filters.minDurationMs) : ''
              }
            />
          </div>
          <button type="submit">Apply Trace Filters</button>
        </form>
      </section>

      <section aria-label="Duration Breakdown">
        <h2>Trace Duration Breakdown</h2>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="trace-breakdown-caption"
          style={{ overflow: 'auto', maxInlineSize: '100%' }}
        >
          <table>
            <caption id="trace-breakdown-caption">
              Execution duration distribution by span category
            </caption>
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Duration</th>
                <th scope="col">Share</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">LLM Calls</th>
                <td>{formatTraceDuration(liveReport.breakdown.llmMs)}</td>
                <td>{liveReport.breakdown.llmPct}%</td>
              </tr>
              <tr>
                <th scope="row">Tool Calls</th>
                <td>{formatTraceDuration(liveReport.breakdown.toolMs)}</td>
                <td>{liveReport.breakdown.toolPct}%</td>
              </tr>
              <tr>
                <th scope="row">Approval Wait</th>
                <td>{formatTraceDuration(liveReport.breakdown.approvalWaitMs)}</td>
                <td>{liveReport.breakdown.approvalWaitPct}%</td>
              </tr>
              <tr>
                <th scope="row">Orchestration</th>
                <td>{formatTraceDuration(liveReport.breakdown.orchestrationMs)}</td>
                <td>{liveReport.breakdown.orchestrationPct}%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="Waterfall Timeline">
        <h2>Span Waterfall Timeline</h2>
        {visibleSpans.length === 0 ? (
          <p>No spans match the active trace filters.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="Scrollable trace timeline"
            style={{ overflowX: 'auto', maxInlineSize: '100%' }}
          >
            <div style={{ minInlineSize: '640px' }}>
              {Array.from(groupedSpans.entries()).map(([groupLabel, spans]) => (
                <div key={groupLabel} style={{ marginBlockEnd: '1rem' }}>
                  {groupBy !== 'none' ? <h3>{groupLabel}</h3> : null}
                  <ol aria-label="Span Waterfall Rows">
                    {spans.map((span) => {
                      const annotation = resolveSpanAnnotation(span, liveReport);
                      return (
                        <li
                          key={span.spanId}
                          data-span-id={span.spanId}
                          data-category={span.category}
                          data-layout={span.isParallel ? 'parallel' : 'sequential'}
                          data-anomaly={span.isSlowAnomaly ? 'slow' : 'normal'}
                          style={{
                            paddingInlineStart: `${span.depth * 16}px`,
                            marginBlockEnd: '0.75rem',
                          }}
                        >
                          <div>
                            <button
                              type="button"
                              aria-expanded={activeSpan?.spanId === span.spanId}
                              onClick={(): void => {
                                setSelectedSpanId(span.spanId);
                              }}
                            >
                              <strong>{span.name}</strong>
                            </button>{' '}
                            [{span.category}] · <span>{formatTraceDuration(span.durationMs)}</span>{' '}
                            ·{' '}
                            <span>
                              {span.isParallel
                                ? `Parallel Group #${span.parallelGroup}`
                                : 'Sequential'}
                            </span>
                            {annotation !== null ? (
                              <strong> · Annotation: {annotation}</strong>
                            ) : null}
                            {span.isSlowAnomaly ? (
                              <strong> · Slow Anomaly ({span.anomalyRatio}x median)</strong>
                            ) : null}
                            {span.status === 'ERROR' ? (
                              <strong> · Error: {span.errorMessage}</strong>
                            ) : null}
                          </div>
                          <div
                            aria-hidden="true"
                            style={{
                              background: 'var(--nx-input-bg)',
                              border: '1px solid var(--nx-border)',
                              blockSize: '8px',
                              inlineSize: '100%',
                              borderRadius: '2px',
                              position: 'relative',
                              marginBlock: '0.25rem',
                            }}
                          >
                            <div
                              style={{
                                position: 'absolute',
                                insetInlineStart: `${span.offsetPct}%`,
                                inlineSize: `${span.widthPct}%`,
                                blockSize: '100%',
                                borderRadius: '2px',
                                background: span.isSlowAnomaly
                                  ? 'var(--nx-warning)'
                                  : span.status === 'ERROR'
                                    ? 'var(--nx-danger)'
                                    : 'var(--nx-accent)',
                              }}
                            />
                          </div>
                          <div>
                            <span>
                              Agent: {span.agentId ?? 'system'}
                              {span.toolId !== undefined ? ` · Tool: ${span.toolId}` : ''} · Offset:{' '}
                              {formatTraceDuration(span.offsetMs)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {activeSpan !== undefined ? (
        <section aria-label="Selected Span Details">
          <h2>Span Inspector: {activeSpan.name}</h2>
          <p>
            Status: <strong>{activeSpan.status}</strong> · Duration:{' '}
            {formatTraceDuration(activeSpan.durationMs)}
          </p>
          <details>
            <summary>Technical details</summary>
            <div>
              <strong>Input:</strong>{' '}
              <code>{JSON.stringify(activeSpan.inputPayload ?? activeSpan.attributes)}</code>
            </div>
            <div>
              <strong>Output:</strong>{' '}
              <code>
                {JSON.stringify(activeSpan.outputPayload ?? { status: activeSpan.status })}
              </code>
            </div>
          </details>
          {activeSpan.errorMessage !== undefined ? (
            <div role="alert">
              <strong>Error:</strong> {activeSpan.errorMessage}
            </div>
          ) : null}
        </section>
      ) : null}

      {compareReport !== undefined ? (
        <section aria-label="Side-by-Side Trace Comparison">
          <h2>
            Side-by-Side Compare: {liveReport.executionId ?? liveReport.traceId} vs{' '}
            {compareReport.executionId ?? compareReport.traceId}
          </h2>
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="trace-compare-caption"
            style={{ overflow: 'auto', maxInlineSize: '100%' }}
          >
            <table>
              <caption id="trace-compare-caption">
                Execution latency, span count, and error delta comparison
              </caption>
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">Primary ({liveReport.traceId})</th>
                  <th scope="col">Baseline ({compareReport.traceId})</th>
                  <th scope="col">Delta</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Total Duration</th>
                  <td>{formatTraceDuration(liveReport.totalDurationMs)}</td>
                  <td>{formatTraceDuration(compareReport.totalDurationMs)}</td>
                  <td>{liveReport.totalDurationMs - compareReport.totalDurationMs}ms</td>
                </tr>
                <tr>
                  <th scope="row">Span Count</th>
                  <td>{liveReport.spanCount}</td>
                  <td>{compareReport.spanCount}</td>
                  <td>{liveReport.spanCount - compareReport.spanCount}</td>
                </tr>
                <tr>
                  <th scope="row">Slow Anomalies</th>
                  <td>{liveReport.anomalyCount}</td>
                  <td>{compareReport.anomalyCount}</td>
                  <td>{liveReport.anomalyCount - compareReport.anomalyCount}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section aria-label="Approval to Execution Span Links">
        <h2>Span Links</h2>
        {liveReport.spanLinks.length === 0 ? (
          <p>No cross-span links recorded for this trace.</p>
        ) : (
          <ul>
            {liveReport.spanLinks.map((link) => (
              <li key={`${link.sourceSpanId}-${link.linkedSpanId}`}>
                {link.sourceSpanName} ({link.sourceSpanId}) → {link.linkedSpanId} [
                {link.relationship}]
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
