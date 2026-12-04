/**
 * @nexus/web - Cost Estimation & History Dashboard UI
 * Phase 39: Configurable Model Pricing, Projection & USD (4 decimals) Cost History
 */

import type { CostUiHistoryBucket, CostUiModelRate, CostUiProjection } from './cost-types';

export interface CostDashboardProps {
  readonly organizationName: string;
  readonly currency?: 'USD' | undefined;
  readonly totalCostUsd: number;
  readonly granularity: 'daily' | 'monthly';
  readonly models: readonly CostUiModelRate[];
  readonly history: readonly CostUiHistoryBucket[];
  readonly projection?: CostUiProjection | undefined;
}

export function formatUsd4(value: number): string {
  return `$${Number(value).toFixed(4)}`;
}

export function CostDashboard({
  organizationName,
  totalCostUsd,
  granularity,
  models,
  history,
  projection,
}: CostDashboardProps): JSX.Element {
  return (
    <section aria-label="Cost Estimation Dashboard">
      <header>
        <h1>Cost &amp; Model Pricing — {organizationName}</h1>
        <p>
          Organization Spend ({granularity}): <strong>{formatUsd4(totalCostUsd)} USD</strong>
        </p>
      </header>

      {projection !== undefined ? (
        <section aria-label="Execution Cost Projection">
          <h2>Active Execution Cost Projection</h2>
          <p>
            Steps Completed: {projection.completedSteps}/{projection.totalPlannedSteps} · Spent So
            Far: <strong>{formatUsd4(projection.spentSoFarUsd)}</strong> · Remaining Estimate:{' '}
            <strong>{formatUsd4(projection.estimatedRemainingUsd)}</strong> · Projected Total:{' '}
            <strong>{formatUsd4(projection.projectedTotalUsd)}</strong>
          </p>
        </section>
      ) : null}

      <section aria-label="Supported Model Pricing">
        <h2>Configured Cost Models (USD / 1K Tokens)</h2>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="cost-models-caption"
          style={{ overflow: 'auto', maxInlineSize: '100%' }}
        >
          <table>
            <caption id="cost-models-caption">Per-model input, output, and request rates</caption>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Provider</th>
                <th scope="col">Input / 1K</th>
                <th scope="col">Output / 1K</th>
                <th scope="col">Deployment</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id}>
                  <th scope="row">{m.modelName}</th>
                  <td>{m.provider}</td>
                  <td>{formatUsd4(m.inputCostPer1kUsd)}</td>
                  <td>{formatUsd4(m.outputCostPer1kUsd)}</td>
                  <td>{m.isLocal ? 'Local ($0.0000)' : 'Cloud API'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="Cost History Aggregation">
        <h2>Cost History ({granularity})</h2>
        {history.length === 0 ? (
          <p>No execution cost records recorded yet.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="cost-history-caption"
            style={{ overflow: 'auto', maxInlineSize: '100%' }}
          >
            <table>
              <caption id="cost-history-caption">
                Aggregated LLM, tool, and infrastructure spend in USD (4 decimal precision)
              </caption>
              <thead>
                <tr>
                  <th scope="col">Period</th>
                  <th scope="col">Executions</th>
                  <th scope="col">LLM Cost</th>
                  <th scope="col">Tool Cost</th>
                  <th scope="col">Infra Cost</th>
                  <th scope="col">Total (USD)</th>
                </tr>
              </thead>
              <tbody>
                {history.map((bucket) => (
                  <tr key={bucket.period}>
                    <th scope="row">{bucket.period}</th>
                    <td>{bucket.executionCount}</td>
                    <td>{formatUsd4(bucket.llmCost)}</td>
                    <td>{formatUsd4(bucket.toolCost)}</td>
                    <td>{formatUsd4(bucket.infrastructureCost)}</td>
                    <td>{formatUsd4(bucket.totalCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
