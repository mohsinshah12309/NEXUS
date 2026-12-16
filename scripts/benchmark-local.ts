import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import path from 'node:path';

import { createPostgresClient, runLoad, type LoadReport } from '../packages/shared/src';
async function main(): Promise<void> {
  const output = path.resolve(process.argv[2] ?? 'docs/benchmarks/local-postgres.json');
  const client = createPostgresClient({
    connectionString: 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational',
    maxConnections: 8,
    minConnections: 0,
    maxPending: 40,
  });
  try {
    const operation = async (): Promise<number> => {
      const result = await client.pool.query(
        'SELECT sum(value)::integer AS total FROM generate_series(1,1000) AS value'
      );
      return result.rows[0]?.total === 500500 ? 200 : 500;
    };
    for (let i = 0; i < 10; i++) await operation();
    const variants: { concurrency: number; runs: LoadReport[] }[] = [];
    for (const concurrency of [1, 4, 16]) {
      const runs = [];
      for (let repeat = 0; repeat < 3; repeat++)
        runs.push(await runLoad(operation, 100, concurrency));
      variants.push({ concurrency, runs });
    }
    const median = (values: number[]): number =>
      [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const comparisons = variants.map((variant) => ({
      concurrency: variant.concurrency,
      medianThroughputPerSecond: median(variant.runs.map((run) => run.throughputPerSecond)),
      medianP95Ms: median(variant.runs.map((run) => run.p95Ms)),
      errors: variant.runs.reduce((sum, run) => sum + run.errors, 0),
    }));
    const report = {
      schemaVersion: 1,
      recordedAt: new Date().toISOString(),
      revision: execFileSync('git', ['rev-parse', 'HEAD'], {
        encoding: 'utf8',
        windowsHide: true,
      }).trim(),
      environment: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        cpuModel: cpus()[0]?.model ?? 'unknown',
        logicalCpus: cpus().length,
        memoryBytes: totalmem(),
      },
      methodology: {
        target: 'local PostgreSQL',
        query: 'sum generate_series(1,1000)',
        warmups: 10,
        requestsPerRun: 100,
        repeats: 3,
        poolConnections: 8,
        paidServices: 0,
      },
      variants,
      comparisons,
      limits: [
        'Microbenchmark, not production application capacity',
        'Concurrency variants share one code revision',
        'Run order and local cache/load influence measurements',
        'Live API and worker measurements are recorded separately in phase 126',
      ],
    };
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    process.stdout.write(JSON.stringify({ output, comparisons }) + '\n');
    if (comparisons.some((value) => value.errors > 0)) process.exitCode = 1;
  } finally {
    await client.pool.end();
  }
}
void main().catch(() => {
  process.stderr.write('Local benchmark failed\n');
  process.exitCode = 1;
});
