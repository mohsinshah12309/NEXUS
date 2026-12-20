'use client';

/**
 * @nexus/web - Cost Estimation & History Dashboard UI
 * Phase 39 & Phase 66: Configurable Model Pricing, Projection, Budgets & Live API Sync
 */

import { useCallback, useMemo, useRef, useState } from 'react';

import { NexusWebApiClient } from '../../lib/api-client';
import { useLiveApiSync } from '../../lib/use-live-api-sync';
import { SceneIntro } from '../layout/Studio';
import { LiveSyncStatusBar } from '../ui/LiveSyncStatusBar';

import type {
  CostUiBudgetStatus,
  CostUiHistoryBucket,
  CostUiModelRate,
  CostUiProjection,
} from './cost-types';

export interface CostDashboardProps {
  readonly organizationName: string;
  readonly currency?: 'USD' | undefined;
  readonly totalCostUsd: number;
  readonly granularity: 'daily' | 'monthly';
  readonly models: readonly CostUiModelRate[];
  readonly history: readonly CostUiHistoryBucket[];
  readonly projection?: CostUiProjection | undefined;
  readonly budgets?: readonly CostUiBudgetStatus[] | undefined;
  readonly apiBaseUrl?: string | undefined;
  readonly autoSync?: boolean | undefined;
}

interface CostsLivePayload {
  readonly totalCostUsd: number;
  readonly granularity: 'daily' | 'monthly';
  readonly models: readonly CostUiModelRate[];
  readonly history: readonly CostUiHistoryBucket[];
  readonly budgets: readonly CostUiBudgetStatus[];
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
  budgets = [],
  apiBaseUrl = '/api/v1',
  autoSync = true,
}: CostDashboardProps): JSX.Element {
  const client = useMemo(() => new NexusWebApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const [activeGranularity, setActiveGranularity] = useState<'daily' | 'monthly'>(granularity);
  const granularityRef = useRef<'daily' | 'monthly'>(granularity);

  const fetchCosts = useCallback(
    async (signal: AbortSignal): Promise<CostsLivePayload> => {
      const targetGranularity = granularityRef.current;
      const [modelsRes, budgetsRes, historyRes] = await Promise.all([
        client.listCostModels(signal),
        client.listBudgets(signal),
        client.getCostHistory(targetGranularity, signal),
      ]);
      return {
        totalCostUsd: historyRes.totalCostUsd,
        granularity: historyRes.granularity,
        models: modelsRes.items,
        history: historyRes.buckets,
        budgets: budgetsRes.items,
      };
    },
    [client]
  );

  const sync = useLiveApiSync<CostsLivePayload>({
    initialData: {
      totalCostUsd,
      granularity,
      models,
      history,
      budgets,
    },
    fetchData: fetchCosts,
    enabled: autoSync,
  });

  const liveModels = sync.data.models;
  const liveHistory = sync.data.history;
  const liveBudgets = sync.data.budgets;
  const liveTotalCostUsd = sync.data.totalCostUsd;
  const displayGranularity =
    sync.status === 'connected' ? sync.data.granularity : activeGranularity;

  const exceededBudgets = liveBudgets.filter((b) => b.status === 'exceeded');
  const warningBudgets = liveBudgets.filter((b) => b.status === 'warning');

  const handleGranularityChange = (next: 'daily' | 'monthly'): void => {
    granularityRef.current = next;
    setActiveGranularity(next);
    void sync.refresh();
  };

  return (
    <section aria-label="Cost Estimation Dashboard">
      <SceneIntro route="costs">
        <h1>Costs</h1>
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
              Organization Spend ({displayGranularity}):{' '}
              <strong>{formatUsd4(liveTotalCostUsd)} USD</strong>
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.75rem' }}>
            <div role="group" aria-label="Cost granularity">
              <button
                type="button"
                aria-pressed={displayGranularity === 'daily'}
                onClick={(): void => {
                  handleGranularityChange('daily');
                }}
              >
                Daily
              </button>
              <button
                type="button"
                aria-pressed={displayGranularity === 'monthly'}
                onClick={(): void => {
                  handleGranularityChange('monthly');
                }}
              >
                Monthly
              </button>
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
        </div>
        {exceededBudgets.length > 0 ? (
          <div role="alert">
            Hard Budget Limit Reached: {exceededBudgets.length} scope(s) at 100% — new executions
            are blocked until next monthly reset on day 1.
          </div>
        ) : null}
        {warningBudgets.length > 0 ? (
          <div role="status">
            Budget Alert (&ge;80%): {warningBudgets.length} scope(s) exceeded the 80% monthly
            warning threshold.
          </div>
        ) : null}
      </header>

      <section aria-label="Budget Enforcement Status">
        <h2>Monthly Budget Limits</h2>
        {liveBudgets.length === 0 ? (
          <p>No monthly organization or agent budget caps configured.</p>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="budget-limits-caption"
            style={{ overflow: 'auto', maxInlineSize: '100%' }}
          >
            <table>
              <caption id="budget-limits-caption">
                Current spend, effective limit, remaining budget, and projected monthly spend (USD)
              </caption>
              <thead>
                <tr>
                  <th scope="col">Scope</th>
                  <th scope="col">Current Spend</th>
                  <th scope="col">Limit</th>
                  <th scope="col">Remaining</th>
                  <th scope="col">Projected</th>
                  <th scope="col">Carry-Over</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {liveBudgets.map((b) => (
                  <tr key={b.id}>
                    <th scope="row">{b.agentId ?? 'Organization-Wide'}</th>
                    <td>
                      {formatUsd4(b.currentSpendUsd)} ({b.utilizationPct}%)
                    </td>
                    <td>{formatUsd4(b.effectiveLimitUsd)}</td>
                    <td>{formatUsd4(b.remainingUsd)}</td>
                    <td>{formatUsd4(b.projectedMonthlySpendUsd)}</td>
                    <td>{b.carryOver ? 'Enabled' : `Reset Day ${b.resetDayOfMonth}`}</td>
                    <td>{b.status.toUpperCase()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
              {liveModels.map((m) => (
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
        <h2>Cost History ({displayGranularity})</h2>
        {liveHistory.length === 0 ? (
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
                {liveHistory.map((bucket) => (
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
