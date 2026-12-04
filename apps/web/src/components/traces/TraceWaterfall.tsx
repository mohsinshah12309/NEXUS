/**
 * @nexus/web - Distributed Trace Waterfall & Anomaly Inspector UI
 * Phase 37: Waterfall view (sequential & parallel), span links, search, breakdown, export & >2x median anomaly flagging
 */

import { type TraceUiReport, formatTraceDuration } from './trace-types';

export interface TraceSearchFilterState {
  readonly executionId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly error?: string | undefined;
}

export interface TraceWaterfallProps {
  readonly report: TraceUiReport;
  readonly filters?: TraceSearchFilterState | undefined;
  readonly onSearchSubmit?: ((filters: TraceSearchFilterState) => void) | undefined;
  readonly onExportJson?: ((traceId: string) => void) | undefined;
}

export function TraceWaterfall({
  report,
  filters = {},
  onSearchSubmit,
  onExportJson,
}: TraceWaterfallProps): JSX.Element {
  const queryLowerError = filters.error?.trim().toLowerCase() ?? '';
  const visibleSpans = report.spans.filter((span) => {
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

  const exportUrl = `/api/v1/executions/${encodeURIComponent(
    report.executionId ?? report.traceId
  )}/trace?format=json`;

  return (
    <section aria-label="Distributed Execution Trace Waterfall">
      <header>
        <h1>Distributed Trace — {report.executionId ?? report.traceId}</h1>
        <p>
          Trace ID: <code>{report.traceId}</code> · Total Duration:{' '}
          <strong>{formatTraceDuration(report.totalDurationMs)}</strong> · Median Span:{' '}
          <strong>{formatTraceDuration(report.medianSpanDurationMs)}</strong> · Spans:{' '}
          <strong>{report.spanCount}</strong>
        </p>

        {report.anomalyCount > 0 ? (
          <div role="alert">
            Slow Span Anomaly Detected: {report.anomalyCount} span(s) exceeded{' '}
            {report.anomalyThresholdMultiplier}x median duration (
            {formatTraceDuration(report.medianSpanDurationMs * report.anomalyThresholdMultiplier)}).
          </div>
        ) : null}

        <div>
          {onExportJson !== undefined ? (
            <button
              type="button"
              onClick={(): void => {
                onExportJson(report.traceId);
              }}
            >
              Export Trace JSON
            </button>
          ) : (
            <a href={exportUrl} download={`trace-${report.traceId}.json`}>
              Export Trace JSON ({exportUrl})
            </a>
          )}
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
                <td>{formatTraceDuration(report.breakdown.llmMs)}</td>
                <td>{report.breakdown.llmPct}%</td>
              </tr>
              <tr>
                <th scope="row">Tool Calls</th>
                <td>{formatTraceDuration(report.breakdown.toolMs)}</td>
                <td>{report.breakdown.toolPct}%</td>
              </tr>
              <tr>
                <th scope="row">Approval Wait</th>
                <td>{formatTraceDuration(report.breakdown.approvalWaitMs)}</td>
                <td>{report.breakdown.approvalWaitPct}%</td>
              </tr>
              <tr>
                <th scope="row">Orchestration</th>
                <td>{formatTraceDuration(report.breakdown.orchestrationMs)}</td>
                <td>{report.breakdown.orchestrationPct}%</td>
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
          <ol aria-label="Span Waterfall Rows">
            {visibleSpans.map((span) => (
              <li
                key={span.spanId}
                data-span-id={span.spanId}
                data-category={span.category}
                data-layout={span.isParallel ? 'parallel' : 'sequential'}
                data-anomaly={span.isSlowAnomaly ? 'slow' : 'normal'}
                style={{ paddingInlineStart: `${span.depth * 16}px`, marginBlockEnd: '0.75rem' }}
              >
                <div>
                  <strong>{span.name}</strong> [{span.category}] ·{' '}
                  <span>{formatTraceDuration(span.durationMs)}</span> ·{' '}
                  <span>
                    {span.isParallel ? `Parallel Group #${span.parallelGroup}` : 'Sequential'}
                  </span>
                  {span.isSlowAnomaly ? (
                    <strong> · Slow Anomaly ({span.anomalyRatio}x median)</strong>
                  ) : null}
                  {span.status === 'ERROR' ? <strong> · Error: {span.errorMessage}</strong> : null}
                </div>
                <div
                  aria-hidden="true"
                  style={{
                    background: 'rgba(148, 163, 184, 0.2)',
                    blockSize: '8px',
                    inlineSize: '100%',
                    borderRadius: '4px',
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
                      borderRadius: '4px',
                      background: span.isSlowAnomaly
                        ? '#f97316'
                        : span.status === 'ERROR'
                          ? '#ef4444'
                          : '#38bdf8',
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
            ))}
          </ol>
        )}
      </section>

      <section aria-label="Approval to Execution Span Links">
        <h2>Span Links</h2>
        {report.spanLinks.length === 0 ? (
          <p>No cross-span links recorded for this trace.</p>
        ) : (
          <ul>
            {report.spanLinks.map((link) => (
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
