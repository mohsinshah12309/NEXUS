'use client';

/**
 * @nexus/web - Execution Explorer Component
 * Phase 38: Search, Stats, Trace/Cost/Replay Navigation & Accessible Pagination
 */

import { useState } from 'react';

import { readTargetValue } from '../ui/form-helpers';

import type { ExplorerExecutionItem, ExplorerStatsSummary } from './explorer-types';

export interface ExecutionExplorerProps {
  readonly query?: string | undefined;
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
  readonly stats: ExplorerStatsSummary;
  readonly items: readonly ExplorerExecutionItem[];
  readonly onSearch?: ((query: string) => void) | undefined;
  readonly onPageChange?: ((page: number) => void) | undefined;
}

export function ExecutionExplorer({
  query = '',
  page,
  limit,
  total,
  totalPages,
  stats,
  items,
  onSearch,
  onPageChange,
}: ExecutionExplorerProps): JSX.Element {
  const [searchValue, setSearchValue] = useState(query);

  return (
    <section aria-label="Execution Explorer">
      <header>
        <h1>Execution Explorer</h1>
        <p>
          Organization: <code>{stats.organizationId}</code> · Showing {items.length} of {total}{' '}
          executions (Page {page}/{Math.max(1, totalPages)}, limit {limit})
        </p>
      </header>

      <section aria-label="Organization Execution Statistics">
        <h2>Execution Metrics</h2>
        <ul>
          <li>
            Success Rate: <strong>{Math.round(stats.successRate * 1000) / 10}%</strong> (
            {stats.completedCount}/{stats.totalExecutions})
          </li>
          <li>
            Average Duration: <strong>{stats.averageDurationMs}ms</strong>
          </li>
          <li>
            Total Cost: <strong>${stats.totalCostUsd.toFixed(4)}</strong> (Avg $
            {stats.averageCostUsd.toFixed(4)})
          </li>
          <li>
            Tokens Consumed: <strong>{stats.totalTokens}</strong>
          </li>
        </ul>
      </section>

      <section aria-label="Search Executions">
        <h2>Search Inputs &amp; Outputs</h2>
        <search>
          <form
            action="/executions"
            method="GET"
            onSubmit={(event): void => {
              if (onSearch !== undefined) {
                event.preventDefault();
                onSearch(searchValue);
              }
            }}
          >
            <div>
              <label htmlFor="explorer-search-input">Search query</label>
              <input
                id="explorer-search-input"
                name="q"
                type="search"
                placeholder="Search agent ID, tool, error, or Postgres query..."
                value={searchValue}
                onChange={(event): void => {
                  setSearchValue(readTargetValue(event.target));
                }}
              />
            </div>
            <button type="submit">Search Executions</button>
          </form>
        </search>
      </section>

      <section aria-label="Execution Search Results">
        <h2>Matching Executions</h2>
        {items.length === 0 ? (
          <p>No executions matched the active query.</p>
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
                {items.map((item) => (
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

      <nav aria-label="Execution results pagination">
        {onPageChange !== undefined ? (
          <div>
            <button
              type="button"
              disabled={page <= 1}
              onClick={(): void => {
                onPageChange(page - 1);
              }}
            >
              Previous Page
            </button>
            <span>
              Page {page} of {Math.max(1, totalPages)}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={(): void => {
                onPageChange(page + 1);
              }}
            >
              Next Page
            </button>
          </div>
        ) : (
          <p>
            API Pagination: GET /api/v1/executions/search?page={page}&amp;limit={limit}
          </p>
        )}
      </nav>
    </section>
  );
}
