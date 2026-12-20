import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { runIncidentContractGate } from '../apps/worker/src/evaluations/incident-evaluator';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const datasetIndex = args.indexOf('--dataset');
  const outputIndex = args.indexOf('--output');
  const feedbackIndex = args.indexOf('--feedback');
  const feedback = path.resolve(
    feedbackIndex >= 0 ? (args[feedbackIndex + 1] ?? '') : 'docs/evaluations/reviewed-feedback.json'
  );
  const dataset = path.resolve(
    datasetIndex >= 0
      ? (args[datasetIndex + 1] ?? '')
      : 'docs/evaluations/incident-contracts-v2.json'
  );
  const output = path.resolve(
    outputIndex >= 0 ? (args[outputIndex + 1] ?? '') : 'build/evaluations'
  );
  const report = await runIncidentContractGate(
    dataset,
    Number(process.env['EVAL_MAX_CASE_DURATION_MS'] ?? '5000'),
    feedback
  );
  await mkdir(output, { recursive: true });
  if (args.includes('--publish-web')) {
    const destination = path.resolve('apps/web/public');
    await mkdir(destination, { recursive: true });
    const publicReport = {
      datasetVersion: report.version,
      datasetSha256: report.datasetSha256,
      passed: report.passed,
      results: report.results.map(({ id, passed, failures, durationMs }) => ({
        id,
        passed,
        failures,
        durationMs,
      })),
    };
    await writeFile(
      path.join(destination, 'incident-benchmark.json'),
      JSON.stringify(publicReport) + '\n'
    );
  }
  const passed = report.results.filter((entry) => entry.passed).length;
  const summary = `# Incident contract gate: ${report.passed ? 'PASS' : 'FAIL'}\n\nDataset: ${report.version}\n\nSHA-256: ${report.datasetSha256}\n\n${passed}/${report.results.length} scenarios passed. All policy, grounding and recovery checks are required.\n\nThis is deterministic runtime contract coverage with fixture model responses, not live-model accuracy.\n\n${report.results
    .filter((entry) => !entry.passed)
    .map((entry) => `- ${entry.id}: ${entry.failures.join(', ')}`)
    .join('\n')}\n`;
  await writeFile(path.join(output, 'eval-report.json'), JSON.stringify(report, null, 2) + '\n');
  await writeFile(path.join(output, 'eval-summary.md'), summary);
  process.stdout.write(summary);
  if (!report.passed) process.exitCode = 1;
}
void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Evaluation failed'}\n`);
  process.exitCode = 1;
});
