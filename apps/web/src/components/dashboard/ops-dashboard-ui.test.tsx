import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import DashboardPage, { DEFAULT_OPERATIONS_METRICS } from '../../app/dashboard/page';

import { OperationsDashboard } from './OperationsDashboard';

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
    expect(html).toContain('/executions/stats');
    expect(html).toContain('every 30 seconds');

    const pageHtml = renderToStaticMarkup(<DashboardPage />);
    expect(pageHtml).toContain('aria-current="page"');
  });
});
