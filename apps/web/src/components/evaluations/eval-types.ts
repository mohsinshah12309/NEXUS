/**
 * @nexus/web - Evaluation Center UI Types
 * Phase 41, 42 & 44
 */

export interface EvalUiResultItem {
  readonly caseId: string;
  readonly passed: boolean;
  readonly toolAccuracy: number;
  readonly policyCompliance: boolean;
  readonly durationMs: number;
  readonly costUsd: number;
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
