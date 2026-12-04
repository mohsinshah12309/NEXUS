/**
 * @nexus/api - Evaluations Store Contract
 * Phase 41 & 42: Evaluation Cases & Offline Run Persistence
 */

import type { EvaluationResult, EvaluationRunStatus, ToolRiskLevel } from '@nexus/shared';

export interface PersistedEvaluationCase {
  readonly id: string;
  readonly organizationId: string;
  readonly caseKey: string;
  readonly workflowId: string;
  readonly datasetVersion: string;
  readonly category: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly expectedOutput: unknown;
  readonly expectedTools: readonly string[];
  readonly riskLevel: ToolRiskLevel;
  readonly tags: readonly string[];
  readonly policyExpectation: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
}

export interface PersistedEvaluationRun {
  readonly id: string;
  readonly organizationId: string;
  readonly agentVersionId: string;
  readonly evaluatorMode: string;
  readonly status: EvaluationRunStatus;
  readonly caseIds: readonly string[];
  readonly results: readonly EvaluationResult[];
  readonly passRate: number;
  readonly previousRunId: string | null;
  readonly regressionDelta: number | null;
  readonly totalDurationMs: number;
  readonly totalCostUsd: number;
  readonly startedAt: Date;
  readonly completedAt: Date | null;
}

export interface UpsertEvaluationCaseInput {
  readonly organizationId: string;
  readonly caseKey: string;
  readonly workflowId: string;
  readonly datasetVersion: string;
  readonly category: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly expectedOutput: unknown;
  readonly expectedTools: readonly string[];
  readonly riskLevel: ToolRiskLevel;
  readonly tags: readonly string[];
  readonly policyExpectation: Readonly<Record<string, unknown>>;
  readonly createdBy: string;
}

export interface InsertEvaluationRunInput {
  readonly id: string;
  readonly organizationId: string;
  readonly agentVersionId: string;
  readonly evaluatorMode: string;
  readonly status: EvaluationRunStatus;
  readonly caseIds: readonly string[];
  readonly results: readonly EvaluationResult[];
  readonly passRate: number;
  readonly previousRunId?: string | null | undefined;
  readonly regressionDelta?: number | null | undefined;
  readonly totalDurationMs: number;
  readonly totalCostUsd: number;
  readonly startedAt: Date;
  readonly completedAt: Date | null;
  readonly createdBy: string;
}

export abstract class EvaluationsStore {
  abstract upsertEvaluationCaseScoped(
    input: UpsertEvaluationCaseInput
  ): Promise<PersistedEvaluationCase>;

  abstract listEvaluationCasesScoped(filter: {
    readonly organizationId: string;
    readonly datasetVersion?: string | undefined;
    readonly category?: string | undefined;
  }): Promise<readonly PersistedEvaluationCase[]>;

  abstract insertEvaluationRunScoped(
    input: InsertEvaluationRunInput
  ): Promise<PersistedEvaluationRun>;

  abstract findEvaluationRunByIdScoped(
    organizationId: string,
    runId: string
  ): Promise<PersistedEvaluationRun | undefined>;

  abstract listEvaluationRunsScoped(
    organizationId: string,
    agentVersionId?: string
  ): Promise<readonly PersistedEvaluationRun[]>;
}
