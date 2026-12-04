/**
 * @nexus/web - Executive Operations Dashboard Route (/dashboard)
 * Phase 50: Operations Dashboard UI
 */

import type { OperationsDashboardMetrics } from '../../components/dashboard/dashboard-types';
import { OperationsDashboard } from '../../components/dashboard/OperationsDashboard';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

export const DEFAULT_OPERATIONS_METRICS: OperationsDashboardMetrics = {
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

export default function DashboardPage(): JSX.Element {
  return (
    <NexusNavShell currentRoute="dashboard" organizationName="NEXUS Organization">
      <OperationsDashboard
        organizationName="NEXUS Organization"
        initialMetrics={DEFAULT_OPERATIONS_METRICS}
      />
    </NexusNavShell>
  );
}
