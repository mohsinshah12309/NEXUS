'use client';

/**
 * @nexus/web - Execution Explorer Component
 * Phase 38 & Phase 66: Live Search, Stats, Trace/Cost/Replay Navigation & Accessible Pagination
 */

import { useCallback, useMemo, useRef, useState } from 'react';

import { NexusWebApiClient } from '../../lib/api-client';
import { useLiveApiSync } from '../../lib/use-live-api-sync';
import { readTargetValue } from '../ui/form-helpers';
import { LiveSyncStatusBar } from '../ui/LiveSyncStatusBar';

import type { ExplorerExecutionItem, ExplorerStatsSummary } from './explorer-types';

export interface ExecutionExplorerProps {
  readonly query?: string | undefined;
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
  readonly stats: ExplorerStatsSummary;
  readonly items: readonly ExplorerExecutionItem[];
  readonly apiBaseUrl?: string | undefined;
  readonly autoSync?: boolean | undefined;
  readonly onSearch?: ((query: string) => void) | undefined;
  readonly onPageChange?: ((page: number) => void) | undefined;
}

interface ExecutionsLivePayload {
  readonly query: string;
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
  readonly stats: ExplorerStatsSummary;
  readonly items: readonly ExplorerExecutionItem[];
}

export function ExecutionExplorer({
  query = '',
  page,
  limit,
  total,
  totalPages,
  stats,
  items,
  apiBaseUrl = '/api/v1',
  autoSync = true,
  onSearch,
  onPageChange,
}: ExecutionExplorerProps): JSX.Element {
  const client = useMemo(() => new NexusWebApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const [searchValue, setSearchValue] = useState(query);
  const queryRef = useRef(query);
  const pageRef = useRef(page);

  const fetchExecutions = useCallback(
    async (signal: AbortSignal): Promise<ExecutionsLivePayload> => {
      const [searchRes, statsRes] = await Promise.all([
        client.searchExecutions(
          {
            q: queryRef.current,
            page: pageRef.current,
            limit,
          },
          signal
        ),
        client.getExecutionStats(24, signal),
      ]);
      return {
        query: searchRes.query,
        page: searchRes.page,
        limit: searchRes.limit,
        total: searchRes.total,
        totalPages: searchRes.totalPages,
        stats: statsRes,
        items: searchRes.items,
      };
    },
    [client, limit]
  );

  const sync = useLiveApiSync<ExecutionsLivePayload>({
    initialData: { query, page, limit, total, totalPages, stats, items },
    fetchData: fetchExecutions,
    enabled: autoSync,
  });

  const liveData = sync.data;

  const handlePageSelect = (nextPage: number): void => {
    if (onPageChange !== undefined) {
      onPageChange(nextPage);
      return;
    }
    pageRef.current = nextPage;
    void sync.refresh();
  };

  return (
    <section aria-label="Execution Explorer">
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
            <h1>Execution Explorer</h1>
            <p>Find runs by agent, tool or error and review their outcomes.</p>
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
      </header>

      <section aria-label="Organization Execution Statistics">
        <h2>Execution Metrics</h2>
        {liveData.stats.totalExecutions === 0 ? (
          <p>Metrics will appear after the first run.</p>
        ) : (
          <ul>
            <li>
              Success Rate: <strong>{Math.round(liveData.stats.successRate * 1000) / 10}%</strong> (
              {liveData.stats.completedCount}/{liveData.stats.totalExecutions})
            </li>
            <li>
              Average Duration: <strong>{liveData.stats.averageDurationMs}ms</strong>
            </li>
            <li>
              Total Cost: <strong>${liveData.stats.totalCostUsd.toFixed(4)}</strong> (Avg $
              {liveData.stats.averageCostUsd.toFixed(4)})
            </li>
            <li>
              Tokens Consumed: <strong>{liveData.stats.totalTokens}</strong>
            </li>
          </ul>
        )}
      </section>

      <section aria-label="Search Executions">
        <h2>Search Inputs &amp; Outputs</h2>
        <search>
          <form
            action="/executions"
            method="GET"
            onSubmit={(event): void => {
              event.preventDefault();
              if (onSearch !== undefined) {
                onSearch(searchValue);
                return;
              }
              queryRef.current = searchValue;
              pageRef.current = 1;
              void sync.refresh();
            }}
          >
            <div>
              <label htmlFor="explorer-search-input">Search query</label>
              <input
                id="explorer-search-input"
                name="q"
                type="search"
                placeholder="Search by agent, tool or error"
                value={searchValue}
                onChange={(event): void => {
                  setSearchValue(readTargetValue(event.target));
                }}
              />
            </div>
            <button type="submit" disabled={sync.isSyncing}>
              Search Executions
            </button>
          </form>
        </search>
      </section>

      <section aria-label="Execution Search Results">
        <h2>Matching Executions</h2>
        {liveData.items.length === 0 ? (
          <p>No results to show. Try a different search or check back after the next run.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="explorer-table-caption"
            style={{ overflow: 'auto', maxInlineSize: '100%' }}
          >
            <table>
              <caption id="explorer-table-caption">
                Execution explorer results ordered by start time
              </caption>
              <thead>
                <tr>
                  <th scope="col">Execution ID</th>
                  <th scope="col">Status</th>
                  <th scope="col">Agent</th>
                  <th scope="col">Cost (USD)</th>
                  <th scope="col">Matched Snippet</th>
                  <th scope="col">Inspect</th>
                </tr>
              </thead>
              <tbody>
                {liveData.items.map((item) => (
                  <tr key={item.id}>
                    <th scope="row">
                      <code>{item.id}</code>
                    </th>
                    <td>{item.status}</td>
                    <td>{item.agentId ?? 'unassigned'}</td>
                    <td>${item.totalCost.toFixed(4)}</td>
                    <td>{item.matchedSnippet ?? '—'}</td>
                    <td>
                      <a href={`/traces/${encodeURIComponent(item.id)}`}>Trace</a> ·{' '}
                      <a href={`/executions/${encodeURIComponent(item.id)}/replay`}>Replay</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {liveData.totalPages > 1 && (
        <nav aria-label="Execution results pagination">
          <div>
            <button
              type="button"
              disabled={liveData.page <= 1 || sync.isSyncing}
              onClick={(): void => {
                handlePageSelect(liveData.page - 1);
              }}
            >
              Previous Page
            </button>
            <span>
              Page {liveData.page} of {Math.max(1, liveData.totalPages)}
            </span>
            <button
              type="button"
              disabled={liveData.page >= liveData.totalPages || sync.isSyncing}
              onClick={(): void => {
                handlePageSelect(liveData.page + 1);
              }}
            >
              Next Page
            </button>
          </div>
        </nav>
      )}
    </section>
  );
}
