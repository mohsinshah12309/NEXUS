/**
 * @nexus/web - Evaluation Center UI Types
 * Phase 41, 42 & 44
 */

export type EvalFailureCategory = 'tool' | 'policy' | 'accuracy';

export interface EvalUiResultItem {
  readonly caseId: string;
  readonly passed: boolean;
  readonly toolAccuracy: number;
  readonly policyCompliance: boolean;
  readonly durationMs: number;
  readonly costUsd: number;
  readonly inputSummary?: string | undefined;
  readonly expectedSummary?: string | undefined;
  readonly actualSummary?: string | undefined;
  readonly failureType?: EvalFailureCategory | undefined;
}

export interface EvalUiRunSummaryRow {
  readonly runId: string;
  readonly agentVersionId: string;
  readonly passRate: number;
  readonly totalDurationMs: number;
  readonly passedCount: number;
  readonly totalCases: number;
  readonly createdAt: string;
}

export interface EvalUiRegressionPoint {
  readonly dayLabel: string;
  readonly passRatePct: number;
}

export interface EvalUiVersionComparison {
  readonly baselineVersion: string;
  readonly candidateVersion: string;
  readonly baselinePassRatePct: number;
  readonly candidatePassRatePct: number;
  readonly baselineLatencyMs: number;
  readonly candidateLatencyMs: number;
}

export function classifyEvalFailureType(item: EvalUiResultItem): EvalFailureCategory {
  if (item.failureType !== undefined) return item.failureType;
  if (!item.policyCompliance) return 'policy';
  if (item.toolAccuracy < 1) return 'tool';
  return 'accuracy';
}

export interface EvalUiReportSummary {
  readonly runId: string;
  readonly agentVersionId: string;
  readonly evaluatorMode: string;
  readonly totalCases: number;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly passRate: number;
  readonly averageToolAccuracy: number;
  readonly policyComplianceRate: number;
  readonly totalDurationMs: number;
  readonly totalCostUsd: number;
  readonly regressionDelta: number | null;
  readonly failedCases: readonly EvalUiResultItem[];
}

export interface EvalUiDriftTrendPoint {
  readonly period: string;
  readonly sampleCount: number;
  readonly taskCompletionRate: number;
  readonly toolAccuracy: number;
  readonly policyComplianceRate: number;
  readonly averageLatencyMs: number;
  readonly averageCostUsd: number;
}

export interface EvalUiDriftSummary {
  readonly agentId: string;
  readonly paused: boolean;
  readonly sampleRate: number;
  readonly currentTaskCompletionRate: number;
  readonly previousTaskCompletionRate: number;
  readonly taskSuccessDelta: number;
  readonly driftAlertTriggered: boolean;
  readonly alertMessage: string | null;
  readonly trends: readonly EvalUiDriftTrendPoint[];
}
