import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const required = [
  'worker-crash',
  'approval-correlation',
  'operation-journal',
  'database-disconnect',
  'concurrency-boundaries',
  'alert-pages',
];
const dir = mkdtempSync(join(tmpdir(), 'nexus-required-'));
try {
  const report = join(dir, 'results.json');
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      ...required.map((name) => 'tests/integration/' + name + '.integration.test.ts'),
      '--maxWorkers=1',
      '--reporter=json',
      '--outputFile=' + report,
    ],
    {
      stdio: 'inherit',
      env: { ...process.env, NEXUS_LOCAL_POSTGRES_TEST: '1', NEXUS_LOCAL_TEMPORAL_TEST: '1' },
      timeout: 480000,
    }
  );
  if (result.status !== 0)
    throw Error('Integration run failed. Check local PostgreSQL and Temporal.');
  const data = JSON.parse(readFileSync(report, 'utf8'));
  for (const name of required) {
    const suite = data.testResults.find(
      (item) =>
        item.name.endsWith('/' + name + '.integration.test.ts') ||
        item.name.endsWith('\\' + name + '.integration.test.ts')
    );
    if (
      !suite?.assertionResults?.length ||
      suite.assertionResults.some((test) => test.status !== 'passed')
    )
      throw Error('Missing or unsuccessful required suite ' + name);
    console.log(name, 'passed', suite.assertionResults.length);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
