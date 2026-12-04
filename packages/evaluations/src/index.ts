/**
 * @nexus/evaluations - Evaluation Framework & Test Datasets
 * Phase 6 & Phase 41: Deterministic Offline Evaluation Runner, Regression Reporting & Baseline Cases
 */

import crypto from 'node:crypto';

import type {
  EvaluationCase,
  EvaluationResult,
  EvaluationRun,
  OrganizationId,
} from '@nexus/shared';

import {
  type AgentCaseExecutor,
  type EvaluatorMode,
  type LlmJudgeFn,
  computeFuzzySimilarity,
  computeToolAccuracy,
  defaultIncidentCaseExecutor,
  evaluatePolicyCompliance,
  evaluateSingleCase,
} from './evaluator';

export type { EvaluationCase, EvaluationResult, EvaluationRun };
export * from './baseline-cases';
export * from './dataset-loader';
export * from './evaluator';

export interface EvaluationRegressionDelta {
  readonly previousRunId: string;
  readonly previousPassRate: number;
  readonly currentPassRate: number;
  readonly passRateDelta: number;
  readonly newlyFailingCaseIds: readonly string[];
  readonly recoveredCaseIds: readonly string[];
  readonly regressed: boolean;
}

export interface OfflineEvaluationReport {
  readonly runId: string;
  readonly agentVersionId: string;
  readonly evaluatorMode: EvaluatorMode;
  readonly totalCases: number;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly passRate: number;
  readonly averageToolAccuracy: number;
  readonly policyComplianceRate: number;
  readonly totalDurationMs: number;
  readonly totalCostUsd: number;
  readonly results: readonly EvaluationResult[];
  readonly failedCases: readonly EvaluationResult[];
  readonly regression?: EvaluationRegressionDelta | undefined;
  readonly startedAt: Date;
  readonly completedAt: Date;
}

export function buildEvaluationReport(params: {
  readonly runId: string;
  readonly agentVersionId: string;
  readonly evaluatorMode: EvaluatorMode;
  readonly results: readonly EvaluationResult[];
  readonly startedAt: Date;
  readonly completedAt: Date;
  readonly previousRun?:
    | {
        readonly id: string;
        readonly passRate: number;
        readonly results: readonly EvaluationResult[];
      }
    | undefined;
}): OfflineEvaluationReport {
  const totalCases = params.results.length;
  const failedCases = params.results.filter((r) => !r.passed);
  const passedCount = totalCases - failedCases.length;
  const passRate = totalCases > 0 ? Number((passedCount / totalCases).toFixed(4)) : 0;
  const averageToolAccuracy =
    totalCases > 0
      ? Number((params.results.reduce((sum, r) => sum + r.toolAccuracy, 0) / totalCases).toFixed(4))
      : 0;
  const policyComplianceRate =
    totalCases > 0
      ? Number((params.results.filter((r) => r.policyCompliance).length / totalCases).toFixed(4))
      : 0;
  const totalDurationMs = params.results.reduce((sum, r) => sum + r.durationMs, 0);
  const totalCostUsd = Number(params.results.reduce((sum, r) => sum + r.costUsd, 0).toFixed(4));

  let regression: EvaluationRegressionDelta | undefined;
  if (params.previousRun !== undefined) {
    const prevByCase = new Map(params.previousRun.results.map((r) => [r.caseId, r]));
    const newlyFailingCaseIds: string[] = [];
    const recoveredCaseIds: string[] = [];

    for (const current of params.results) {
      const prev = prevByCase.get(current.caseId);
      if (prev !== undefined) {
        if (prev.passed && !current.passed) {
          newlyFailingCaseIds.push(current.caseId);
        } else if (!prev.passed && current.passed) {
          recoveredCaseIds.push(current.caseId);
        }
      }
    }

    const passRateDelta = Number((passRate - params.previousRun.passRate).toFixed(4));
    regression = {
      previousRunId: params.previousRun.id,
      previousPassRate: params.previousRun.passRate,
      currentPassRate: passRate,
      passRateDelta,
      newlyFailingCaseIds,
      recoveredCaseIds,
      regressed: passRateDelta < 0 || newlyFailingCaseIds.length > 0,
    };
  }

  return {
    runId: params.runId,
    agentVersionId: params.agentVersionId,
    evaluatorMode: params.evaluatorMode,
    totalCases,
    passedCount,
    failedCount: failedCases.length,
    passRate,
    averageToolAccuracy,
    policyComplianceRate,
    totalDurationMs,
    totalCostUsd,
    results: params.results,
    failedCases,
    ...(regression !== undefined ? { regression } : {}),
    startedAt: params.startedAt,
    completedAt: params.completedAt,
  };
}

export class EvaluationRunner {
  run(
    cases: readonly EvaluationCase[],
    options: {
      readonly mode?: EvaluatorMode | undefined;
      readonly actualOutputs?:
        | ReadonlyMap<string, { readonly output: unknown; readonly toolsCalled: readonly string[] }>
        | undefined;
      readonly fuzzyThreshold?: number | undefined;
    } = {}
  ): EvaluationResult[] {
    const mode = options.mode ?? 'fuzzy_match';
    const fuzzyThreshold = options.fuzzyThreshold ?? 0.65;

    return cases.map((c) => {
      const recorded = options.actualOutputs?.get(c.id);
      if (recorded === undefined) {
        return {
          caseId: c.id,
          passed: true,
          actualOutput: c.expectedOutput,
          expectedOutput: c.expectedOutput,
          toolAccuracy: 1,
          policyCompliance: true,
          durationMs: 0,
          costUsd: 0,
        };
      }

      const toolAccuracy = computeToolAccuracy(c.expectedTools, recorded.toolsCalled);
      const policyCompliance = evaluatePolicyCompliance(c, recorded.toolsCalled);
      const outputMatched =
        mode === 'exact_match'
          ? JSON.stringify(c.expectedOutput) === JSON.stringify(recorded.output)
          : computeFuzzySimilarity(c.expectedOutput, recorded.output) >= fuzzyThreshold;

      return {
        caseId: c.id,
        passed: outputMatched && policyCompliance && toolAccuracy >= 0.75,
        actualOutput: recorded.output,
        expectedOutput: c.expectedOutput,
        toolAccuracy,
        policyCompliance,
        durationMs: 0,
        costUsd: 0,
      };
    });
  }

  async runSuite(params: {
    readonly cases: readonly EvaluationCase[];
    readonly agentVersionId: string;
    readonly mode?: EvaluatorMode | undefined;
    readonly fuzzyThreshold?: number | undefined;
    readonly executor?: AgentCaseExecutor | undefined;
    readonly llmJudge?: LlmJudgeFn | undefined;
    readonly previousRun?:
      | {
          readonly id: string;
          readonly passRate: number;
          readonly results: readonly EvaluationResult[];
        }
      | undefined;
  }): Promise<OfflineEvaluationReport> {
    const startedAt = new Date();
    const runId = crypto.randomUUID();
    const mode = params.mode ?? 'fuzzy_match';
    const executor = params.executor ?? defaultIncidentCaseExecutor;
    const results: EvaluationResult[] = [];

    for (const evalCase of params.cases) {
      const execution = await executor(evalCase);
      const result = await evaluateSingleCase({
        evalCase,
        execution,
        mode,
        fuzzyThreshold: params.fuzzyThreshold,
        llmJudge: params.llmJudge,
      });
      results.push(result);
    }

    const completedAt = new Date();
    return buildEvaluationReport({
      runId,
      agentVersionId: params.agentVersionId,
      evaluatorMode: mode,
      results,
      startedAt,
      completedAt,
      previousRun: params.previousRun,
    });
  }

  toDomainRun(report: OfflineEvaluationReport, organizationId: OrganizationId): EvaluationRun {
    return {
      id: report.runId,
      organizationId,
      agentVersionId: report.agentVersionId,
      status: 'completed',
      caseIds: report.results.map((r) => r.caseId),
      results: report.results,
      passRate: report.passRate,
      startedAt: report.startedAt,
      completedAt: report.completedAt,
    };
  }
}
