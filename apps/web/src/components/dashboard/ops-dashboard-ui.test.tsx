import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import DashboardPage from '../../app/dashboard/page';

import type { OperationsDashboardMetrics } from './dashboard-types';
import { OperationsDashboard } from './OperationsDashboard';

const DEFAULT_OPERATIONS_METRICS: OperationsDashboardMetrics = {
  activeAgents: 6,
  executionsToday: 142,
  successRatePct: 95.8,
  avgLatencyMs: 412,
  costTodayUsd: 1.4825,
  failureTrendPct: -2.4,
  pendingApprovalsCount: 2,
  hourlyExecutions24h: [
    { hourLabel: '00:00', count: 14, failedCount: 0 },
    { hourLabel: '04:00', count: 18, failedCount: 1 },
    { hourLabel: '08:00', count: 31, failedCount: 1 },
    { hourLabel: '12:00', count: 44, failedCount: 2 },
    { hourLabel: '16:00', count: 22, failedCount: 1 },
    { hourLabel: '20:00', count: 13, failedCount: 0 },
  ],
  agentSuccessRates: [
    { agentName: 'Triage Agent', successRatePct: 98.2, executionCount: 64 },
    { agentName: 'Investigation Agent', successRatePct: 94.5, executionCount: 48 },
    { agentName: 'Execution Agent', successRatePct: 91.0, executionCount: 30 },
  ],
  costTrend7d: [
    { dayLabel: 'D-6', costUsd: 1.92 },
    { dayLabel: 'D-5', costUsd: 2.15 },
    { dayLabel: 'D-4', costUsd: 1.74 },
    { dayLabel: 'D-3', costUsd: 1.61 },
    { dayLabel: 'D-2', costUsd: 1.54 },
    { dayLabel: 'D-1', costUsd: 1.39 },
    { dayLabel: 'Today', costUsd: 1.48 },
  ],
  alerts: {
    budgetWarnings: ['Org monthly budget at 82%'],
    dlqSize: 1,
    driftAlerts: [],
  },
};

describe('Phase 50 Operations Dashboard UI unit tests', () => {
  it('renders 6 KPI widgets, 3 visualizations, budget/DLQ/drift alerts, 30s refresh, and quick actions', () => {
    const html = renderToStaticMarkup(
      <OperationsDashboard
        organizationName="Acme AI Ops"
        initialMetrics={{
          ...DEFAULT_OPERATIONS_METRICS,
          activeAgents: 9,
          executionsToday: 312,
          successRatePct: 97.4,
          avgLatencyMs: 380,
          costTodayUsd: 4.125,
          failureTrendPct: -1.8,
          pendingApprovalsCount: 4,
          alerts: {
            budgetWarnings: ['Triage budget at 85%'],
            dlqSize: 3,
            driftAlerts: ['Policy compliance dropped 6.2pp'],
          },
        }}
      />
    );

    expect(html).toContain('AI Operations Command Center — Acme AI Ops');
    expect(html).toContain('Active Agents');
    expect(html).toContain('>9<');
    expect(html).toContain('312');
    expect(html).toContain('97.4%');
    expect(html).toContain('380 ms');
    expect(html).toContain('$4.1250');
    expect(html).toContain('-1.8%');
    expect(html).toContain('Executions per Hour (24h)');
    expect(html).toContain('Success Rate by Agent');
    expect(html).toContain('Cost Trend (Last 7 Days)');
    expect(html).toContain('Budget Warnings (Triage budget at 85%)');
    expect(html).toContain('DLQ Size: 3 pending');
    expect(html).toContain('Drift Alerts (Policy compliance dropped 6.2pp)');
    expect(html).toContain('Create Incident');
    expect(html).toContain('View Pending Approvals (4)');
    expect(html).not.toContain('/executions/stats');
    expect(html).toContain('every 30 seconds');

    const pageHtml = renderToStaticMarkup(<DashboardPage />);
    expect(pageHtml).toContain('aria-current="page"');
    expect(pageHtml).not.toMatch(/LIVE PROXY|\/api\/v1|82%|Operational Alerts|Core Workspace/);
    expect(pageHtml).toContain('Practice workspace');
    expect(pageHtml).toContain('Search incidents');
    expect(pageHtml).toContain('Sign in');
  });
});
