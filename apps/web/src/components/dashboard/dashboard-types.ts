/**
 * @nexus/web - Operations Dashboard Domain View Types
 * Phase 50: Executive KPI widgets, 24h hourly chart, agent success bar chart & 7d cost line chart
 */

export interface HourlyExecutionPoint {
  readonly hourLabel: string;
  readonly count: number;
  readonly failedCount: number;
}

export interface AgentSuccessPoint {
  readonly agentName: string;
  readonly successRatePct: number;
  readonly executionCount: number;
}

export interface DailyCostPoint {
  readonly dayLabel: string;
  readonly costUsd: number;
}

export interface OperationsAlertSummary {
  readonly budgetWarnings: readonly string[];
  readonly dlqSize: number;
  readonly driftAlerts: readonly string[];
}

export interface OperationsDashboardMetrics {
  readonly activeAgents: number;
  readonly executionsToday: number;
  readonly successRatePct: number;
  readonly avgLatencyMs: number;
  readonly costTodayUsd: number;
  readonly failureTrendPct: number;
  readonly pendingApprovalsCount: number;
  readonly hourlyExecutions24h: readonly HourlyExecutionPoint[];
  readonly agentSuccessRates: readonly AgentSuccessPoint[];
  readonly costTrend7d: readonly DailyCostPoint[];
  readonly alerts: OperationsAlertSummary;
}

export const DEFAULT_REFRESH_INTERVAL_MS = 30_000;
