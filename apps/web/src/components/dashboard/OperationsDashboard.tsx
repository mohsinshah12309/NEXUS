'use client';

/**
 * @nexus/web - Executive Operations Dashboard UI
 * Phase 50: Real-time KPIs, 3 SVG visualizations, alert banners, 30s /executions/stats polling & quick actions
 */

import { useEffect, useState } from 'react';

import { NexusWebApiClient } from '../../lib/api-client';
import { readTargetValue } from '../ui/form-helpers';
import { NexusBadge, NexusButton, NexusCard, NexusModalDialog } from '../ui/primitives';

import { DEFAULT_REFRESH_INTERVAL_MS, type OperationsDashboardMetrics } from './dashboard-types';

export interface OperationsDashboardProps {
  readonly organizationName: string;
  readonly initialMetrics: OperationsDashboardMetrics;
  readonly apiBaseUrl?: string | undefined;
  readonly refreshIntervalMs?: number | undefined;
  readonly onCreateIncident?:
    | ((input: {
        readonly title: string;
        readonly severity: 'low' | 'medium' | 'high' | 'critical';
        readonly description: string;
      }) => Promise<void> | void)
    | undefined;
}

export function OperationsDashboard({
  organizationName,
  initialMetrics,
  apiBaseUrl = '/api/v1',
  refreshIntervalMs = DEFAULT_REFRESH_INTERVAL_MS,
  onCreateIncident,
}: OperationsDashboardProps): JSX.Element {
  const [metrics, setMetrics] = useState<OperationsDashboardMetrics>(initialMetrics);
  const [incidentDialogOpen, setIncidentDialogOpen] = useState(false);
  const [incidentTitle, setIncidentTitle] = useState('');
  const [incidentSeverity, setIncidentSeverity] = useState<'low' | 'medium' | 'high' | 'critical'>(
    'high'
  );
  const [incidentDesc, setIncidentDesc] = useState('');
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [lastUpdatedLabel, setLastUpdatedLabel] = useState('Live sync active (30s)');

  useEffect(() => {
    const client = new NexusWebApiClient({ baseUrl: apiBaseUrl });
    const timer = setInterval((): void => {
      void client
        .getExecutionStats(24)
        .then((stats) => {
          setMetrics((prev) => ({
            ...prev,
            executionsToday:
              typeof stats['totalExecutions'] === 'number'
                ? stats['totalExecutions']
                : prev.executionsToday,
            successRatePct:
              typeof stats['successRate'] === 'number'
                ? Number((stats['successRate'] * 100).toFixed(1))
                : prev.successRatePct,
            avgLatencyMs:
              typeof stats['averageDurationMs'] === 'number'
                ? Math.round(stats['averageDurationMs'])
                : prev.avgLatencyMs,
            costTodayUsd:
              typeof stats['totalCostUsd'] === 'number' ? stats['totalCostUsd'] : prev.costTodayUsd,
            pendingApprovalsCount:
              typeof stats['pendingApprovalCount'] === 'number'
                ? stats['pendingApprovalCount']
                : prev.pendingApprovalsCount,
          }));
          setLastUpdatedLabel(`Synced at ${new Date().toISOString().slice(11, 19)}Z`);
        })
        .catch(() => {
          setLastUpdatedLabel('Live polling awaiting backend connection');
        });
    }, refreshIntervalMs);

    return (): void => {
      clearInterval(timer);
    };
  }, [apiBaseUrl, refreshIntervalMs]);

  const maxHourly = Math.max(1, ...metrics.hourlyExecutions24h.map((h) => h.count));
  const maxCost = Math.max(0.01, ...metrics.costTrend7d.map((d) => d.costUsd));
  const hasAnyAlert =
    metrics.alerts.budgetWarnings.length > 0 ||
    metrics.alerts.dlqSize > 0 ||
    metrics.alerts.driftAlerts.length > 0;

  return (
    <section aria-label="AI Operations Dashboard" style={{ display: 'grid', gap: '1.25rem' }}>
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
          <h1 style={{ margin: 0 }}>AI Operations Command Center — {organizationName}</h1>
          <p style={{ marginBlockStart: '0.25rem', color: '#94a3b8' }}>
            Source: <code>/executions/stats</code> · Refresh: every{' '}
            {Math.round(refreshIntervalMs / 1000)} seconds · {lastUpdatedLabel}
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.625rem' }}>
          <NexusButton
            type="button"
            variant="primary"
            onClick={(): void => {
              setIncidentDialogOpen(true);
            }}
          >
            Create Incident
          </NexusButton>
          <a
            href="/approvals"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              minBlockSize: '44px',
              padding: '0.5rem 0.95rem',
              borderRadius: '0.5rem',
              border: '1px solid rgba(251, 191, 36, 0.45)',
              background: 'rgba(251, 191, 36, 0.12)',
              color: '#fde68a',
              textDecoration: 'none',
              fontWeight: 600,
            }}
          >
            View Pending Approvals ({metrics.pendingApprovalsCount})
          </a>
        </div>
      </header>

      {actionNotice !== null ? (
        <div role="status" aria-live="polite" style={{ color: '#6ee7b7' }}>
          {actionNotice}
        </div>
      ) : null}

      {hasAnyAlert ? (
        <div
          role="alert"
          aria-label="Operations Alert Banner"
          style={{
            border: '1px solid rgba(251, 113, 133, 0.5)',
            borderRadius: '0.75rem',
            background: 'rgba(136, 19, 55, 0.25)',
            padding: '0.875rem 1rem',
          }}
        >
          <strong>Operational Alerts:</strong>{' '}
          {metrics.alerts.budgetWarnings.length > 0
            ? `Budget Warnings (${metrics.alerts.budgetWarnings.join('; ')}) · `
            : ''}
          {metrics.alerts.dlqSize > 0 ? `DLQ Size: ${metrics.alerts.dlqSize} pending · ` : ''}
          {metrics.alerts.driftAlerts.length > 0
            ? `Drift Alerts (${metrics.alerts.driftAlerts.join('; ')})`
            : ''}
        </div>
      ) : null}

      {/* Six Executive KPI Widgets */}
      <div
        aria-label="Executive KPI Widgets"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))',
          gap: '0.875rem',
        }}
      >
        <NexusCard title="Active Agents">
          <strong style={{ fontSize: '1.6rem' }}>{metrics.activeAgents}</strong>
        </NexusCard>
        <NexusCard title="Executions Today">
          <strong style={{ fontSize: '1.6rem' }}>{metrics.executionsToday}</strong>
        </NexusCard>
        <NexusCard title="Success Rate">
          <strong style={{ fontSize: '1.6rem', color: '#6ee7b7' }}>
            {metrics.successRatePct.toFixed(1)}%
          </strong>
        </NexusCard>
        <NexusCard title="Avg Latency">
          <strong style={{ fontSize: '1.6rem' }}>{metrics.avgLatencyMs} ms</strong>
        </NexusCard>
        <NexusCard title="Cost Today">
          <strong style={{ fontSize: '1.6rem' }}>${metrics.costTodayUsd.toFixed(4)}</strong>
        </NexusCard>
        <NexusCard title="Failure Trend">
          <NexusBadge variant={metrics.failureTrendPct <= 0 ? 'success' : 'danger'}>
            {metrics.failureTrendPct > 0
              ? `+${metrics.failureTrendPct.toFixed(1)}%`
              : `${metrics.failureTrendPct.toFixed(1)}%`}
          </NexusBadge>
        </NexusCard>
      </div>

      {/* Visualizations Row */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(19rem, 1fr))',
          gap: '1rem',
        }}
      >
        {/* Chart 1: Executions per hour (24h) */}
        <NexusCard title="Executions per Hour (24h)">
          {metrics.hourlyExecutions24h.length === 0 ? (
            <p>No hourly execution telemetry recorded.</p>
          ) : (
            <svg
              width={480}
              height={160}
              viewBox="0 0 480 160"
              role="img"
              aria-label="Executions per hour over the last 24 hours"
              style={{ maxInlineSize: '100%', height: 'auto' }}
            >
              {metrics.hourlyExecutions24h.map((point, index) => {
                const barWidth = Math.max(
                  8,
                  Math.floor(420 / metrics.hourlyExecutions24h.length) - 4
                );
                const x = 24 + index * (barWidth + 4);
                const height = Math.max(4, Math.round((point.count / maxHourly) * 110));
                const y = 130 - height;
                return (
                  <g key={point.hourLabel}>
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={height}
                      rx={3}
                      fill={point.failedCount > 0 ? '#fbbf24' : '#38bdf8'}
                    />
                    <title>
                      {`${point.hourLabel}: ${point.count} executions (${point.failedCount} failed)`}
                    </title>
                  </g>
                );
              })}
            </svg>
          )}
        </NexusCard>

        {/* Chart 2: Success rate by agent (Bar chart) */}
        <NexusCard title="Success Rate by Agent">
          {metrics.agentSuccessRates.length === 0 ? (
            <p>No agent execution samples recorded yet.</p>
          ) : (
            <div style={{ display: 'grid', gap: '0.625rem' }}>
              {metrics.agentSuccessRates.map((agent) => (
                <div key={agent.agentName} style={{ display: 'grid', gap: '0.25rem' }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '0.85rem',
                    }}
                  >
                    <span>{agent.agentName}</span>
                    <strong>
                      {agent.successRatePct.toFixed(1)}% ({agent.executionCount})
                    </strong>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${agent.agentName} success rate`}
                    aria-valuenow={Math.round(agent.successRatePct)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    style={{
                      blockSize: '10px',
                      borderRadius: '999px',
                      background: '#1e293b',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        inlineSize: `${Math.min(100, Math.max(0, agent.successRatePct))}%`,
                        blockSize: '100%',
                        background: agent.successRatePct >= 90 ? '#34d399' : '#fbbf24',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </NexusCard>

        {/* Chart 3: Cost trend (Line chart, last 7 days) */}
        <NexusCard title="Cost Trend (Last 7 Days)">
          {metrics.costTrend7d.length === 0 ? (
            <p>No 7-day cost history recorded.</p>
          ) : (
            <svg
              width={480}
              height={160}
              viewBox="0 0 480 160"
              role="img"
              aria-label="7-day daily cost trend line chart"
              style={{ maxInlineSize: '100%', height: 'auto' }}
            >
              <polyline
                fill="none"
                stroke="#34d399"
                strokeWidth={3}
                points={metrics.costTrend7d
                  .map((pt, idx) => {
                    const denom = Math.max(1, metrics.costTrend7d.length - 1);
                    const x = 30 + (idx / denom) * 420;
                    const y = 130 - (pt.costUsd / maxCost) * 100;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
              {metrics.costTrend7d.map((pt, idx) => {
                const denom = Math.max(1, metrics.costTrend7d.length - 1);
                const x = 30 + (idx / denom) * 420;
                const y = 130 - (pt.costUsd / maxCost) * 100;
                return (
                  <g key={pt.dayLabel}>
                    <circle cx={x} cy={y} r={4} fill="#38bdf8" />
                    <text x={x} y={150} fontSize={10} fill="#94a3b8" textAnchor="middle">
                      {pt.dayLabel}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </NexusCard>
      </div>

      {/* Create Incident Modal */}
      <NexusModalDialog
        id="ops-create-incident-dialog"
        title="Create Reliability Incident"
        open={incidentDialogOpen}
        onClose={(): void => {
          setIncidentDialogOpen(false);
        }}
      >
        <form
          onSubmit={(e): void => {
            e.preventDefault();
            if (incidentTitle.trim().length === 0) return;
            void Promise.resolve(
              onCreateIncident?.({
                title: incidentTitle.trim(),
                severity: incidentSeverity,
                description: incidentDesc.trim(),
              })
            );
            setActionNotice(`Incident "${incidentTitle.trim()}" submitted (${incidentSeverity}).`);
            setIncidentDialogOpen(false);
            setIncidentTitle('');
            setIncidentDesc('');
          }}
          style={{ display: 'grid', gap: '0.75rem' }}
        >
          <label htmlFor="ops-inc-title">Incident Title</label>
          <input
            id="ops-inc-title"
            name="title"
            required
            value={incidentTitle}
            onChange={(e): void => {
              setIncidentTitle(readTargetValue(e.currentTarget));
            }}
            style={{
              minBlockSize: '44px',
              padding: '0.5rem',
              background: '#0b1020',
              color: '#f8fafc',
              border: '1px solid rgba(148, 163, 184, 0.4)',
              borderRadius: '0.5rem',
            }}
          />

          <label htmlFor="ops-inc-severity">Severity</label>
          <select
            id="ops-inc-severity"
            name="severity"
            value={incidentSeverity}
            onChange={(e): void => {
              setIncidentSeverity(
                readTargetValue(e.currentTarget) as 'low' | 'medium' | 'high' | 'critical'
              );
            }}
            style={{
              minBlockSize: '44px',
              padding: '0.5rem',
              background: '#0b1020',
              color: '#f8fafc',
              border: '1px solid rgba(148, 163, 184, 0.4)',
              borderRadius: '0.5rem',
            }}
          >
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </select>

          <label htmlFor="ops-inc-desc">Description</label>
          <textarea
            id="ops-inc-desc"
            name="description"
            rows={3}
            value={incidentDesc}
            onChange={(e): void => {
              setIncidentDesc(readTargetValue(e.currentTarget));
            }}
            style={{
              padding: '0.5rem',
              background: '#0b1020',
              color: '#f8fafc',
              border: '1px solid rgba(148, 163, 184, 0.4)',
              borderRadius: '0.5rem',
            }}
          />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
            <NexusButton
              type="button"
              onClick={(): void => {
                setIncidentDialogOpen(false);
              }}
            >
              Cancel
            </NexusButton>
            <NexusButton type="submit" variant="primary">
              Launch Workflow
            </NexusButton>
          </div>
        </form>
      </NexusModalDialog>
    </section>
  );
}
