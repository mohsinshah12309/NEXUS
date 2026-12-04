/**
 * @nexus/evaluations - CI Evaluation Quality Gate & PR Summary Reporter
 * Phase 43: Blocks merges if pass rate < 90% or case duration exceeds benchmark
 */

import fs from 'node:fs';
import path from 'node:path';

import { loadEvaluationDatasetVersion } from './dataset-loader';
import type { AgentCaseExecutor } from './evaluator';
import { EvaluationRunner, type OfflineEvaluationReport } from './runner';

export const DEFAULT_CI_MIN_PASS_RATE = 0.9;
export const DEFAULT_CI_MAX_CASE_DURATION_MS = 5000;

export interface CiEvaluationGateOptions {
  readonly agentVersionId?: string | undefined;
  readonly datasetVersion?: string | undefined;
  readonly minPassRate?: number | undefined;
  readonly maxDurationPerCaseMs?: number | undefined;
  readonly outputDir?: string | undefined;
  readonly executor?: AgentCaseExecutor | undefined;
}

export interface CiEvaluationGateResult {
  readonly passed: boolean;
  readonly passRate: number;
  readonly minPassRate: number;
  readonly maxCaseDurationMs: number;
  readonly maxDurationLimitMs: number;
  readonly totalCases: number;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly slowCaseIds: readonly string[];
  readonly failureReasons: readonly string[];
  readonly summaryMarkdown: string;
  readonly report: OfflineEvaluationReport;
}

export function formatCiPrSummaryMarkdown(
  result: Omit<CiEvaluationGateResult, 'summaryMarkdown'>
): string {
  const passPct = (result.passRate * 100).toFixed(2);
  const thresholdPct = (result.minPassRate * 100).toFixed(0);
  const badge = result.passed ? 'PASS' : 'BLOCKED';

  const lines: string[] = [
    `## NEXUS Offline Evaluation CI Gate: ${badge}`,
    '',
    '| Metric | Value | Threshold / Status |',
    '| :--- | :--- | :--- |',
    `| Dataset & Cases | ${result.totalCases} scenarios | ${result.passedCount} passed / ${result.failedCount} failed |`,
    `| Pass Rate | ${passPct}% | Minimum ${thresholdPct}% |`,
    `| Max Case Duration | ${result.maxCaseDurationMs}ms | Limit ${result.maxDurationLimitMs}ms |`,
    `| Total Cost (USD) | $${result.report.totalCostUsd.toFixed(4)} | Tool Accuracy ${(result.report.averageToolAccuracy * 100).toFixed(1)}% |`,
    `| Policy Compliance | ${(result.report.policyComplianceRate * 100).toFixed(1)}% | Required |`,
    '',
  ];

  if (result.failureReasons.length > 0) {
    lines.push('### Blocking Reasons', '');
    for (const reason of result.failureReasons) {
      lines.push(`- ${reason}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export async function runCiEvaluationGate(
  options: CiEvaluationGateOptions = {}
): Promise<CiEvaluationGateResult> {
  const minPassRate = options.minPassRate ?? DEFAULT_CI_MIN_PASS_RATE;
  const maxDurationLimitMs = options.maxDurationPerCaseMs ?? DEFAULT_CI_MAX_CASE_DURATION_MS;
  const dataset = loadEvaluationDatasetVersion(options.datasetVersion);
  const runner = new EvaluationRunner();

  const report = await runner.runSuite({
    cases: dataset.domainCases,
    agentVersionId: options.agentVersionId ?? `ci-${dataset.version}`,
    mode: 'exact_match',
    executor: options.executor,
  });

  const maxCaseDurationMs = report.results.reduce((max, item) => Math.max(max, item.durationMs), 0);
  const slowCaseIds = report.results
    .filter((item) => item.durationMs > maxDurationLimitMs)
    .map((item) => item.caseId);

  const failureReasons: string[] = [];
  if (report.passRate < minPassRate) {
    failureReasons.push(
      `Pass rate ${(report.passRate * 100).toFixed(2)}% is below required ${(minPassRate * 100).toFixed(0)}% threshold.`
    );
  }
  if (slowCaseIds.length > 0) {
    failureReasons.push(
      `${slowCaseIds.length} case(s) exceeded ${maxDurationLimitMs}ms max duration benchmark (${slowCaseIds.join(', ')}).`
    );
  }

  const baseResult: Omit<CiEvaluationGateResult, 'summaryMarkdown'> = {
    passed: failureReasons.length === 0,
    passRate: report.passRate,
    minPassRate,
    maxCaseDurationMs,
    maxDurationLimitMs,
    totalCases: report.totalCases,
    passedCount: report.passedCount,
    failedCount: report.failedCount,
    slowCaseIds,
    failureReasons,
    report,
  };

  const summaryMarkdown = formatCiPrSummaryMarkdown(baseResult);
  const fullResult: CiEvaluationGateResult = {
    ...baseResult,
    summaryMarkdown,
  };

  if (options.outputDir !== undefined) {
    fs.mkdirSync(options.outputDir, { recursive: true });
    fs.writeFileSync(
      path.join(options.outputDir, 'eval-report.json'),
      `${JSON.stringify(fullResult, null, 2)}\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(options.outputDir, 'eval-summary.md'),
      `${summaryMarkdown}\n`,
      'utf8'
    );
  }

  return fullResult;
}
