/**
 * @nexus/ci - Offline Evaluation CI Gate Runner
 * Phase 43: Runs dataset evaluations, writes JSON/Markdown artifacts, exits non-zero if pass rate < 90% or latency benchmark exceeded
 */

import path from 'node:path';

import {
  DEFAULT_CI_MAX_CASE_DURATION_MS,
  DEFAULT_CI_MIN_PASS_RATE,
  runCiEvaluationGate,
} from '../packages/evaluations/src';

async function main(): Promise<void> {
  const minPassRate = Number(process.env['EVAL_MIN_PASS_RATE'] ?? DEFAULT_CI_MIN_PASS_RATE);
  const maxDurationPerCaseMs = Number(
    process.env['EVAL_MAX_CASE_DURATION_MS'] ?? DEFAULT_CI_MAX_CASE_DURATION_MS
  );
  const datasetVersion = process.env['EVAL_DATASET_VERSION'] ?? 'v1.1';
  const outputDir = path.resolve(process.cwd(), 'build/evaluations');

  const result = await runCiEvaluationGate({
    datasetVersion,
    minPassRate: Number.isFinite(minPassRate) ? minPassRate : DEFAULT_CI_MIN_PASS_RATE,
    maxDurationPerCaseMs: Number.isFinite(maxDurationPerCaseMs)
      ? maxDurationPerCaseMs
      : DEFAULT_CI_MAX_CASE_DURATION_MS,
    outputDir,
  });

  process.stdout.write(`${result.summaryMarkdown}\n`);
  if (!result.passed) {
    process.stderr.write(`Evaluation CI Gate Failed:\n- ${result.failureReasons.join('\n- ')}\n`);
    process.exit(1);
  }
}

void main();
