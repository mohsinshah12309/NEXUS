'use client';

import { useLiveApiSync } from '../../lib/use-live-api-sync';
import { NexusCard } from '../ui/primitives';

interface Benchmark {
  readonly datasetVersion: string;
  readonly datasetSha256: string;
  readonly passed: boolean;
  readonly results: readonly {
    readonly id: string;
    readonly passed: boolean;
    readonly failures: readonly string[];
    readonly durationMs: number;
  }[];
}

export function PublishedBenchmark(): JSX.Element {
  const report = useLiveApiSync<Benchmark | null>({
    initialData: null,
    fetchData: async (signal) => {
      const response = await fetch('/incident-benchmark.json', { signal, cache: 'no-store' });
      if (!response.ok) throw Error('Benchmark unavailable');
      return (await response.json()) as Benchmark;
    },
  });
  const data = report.data;
  return (
    <NexusCard title="Deployed incident benchmark">
      <p>Deterministic runtime checks with fixture model responses.</p>
      {report.isSyncing ? <p role="status">Loading benchmark…</p> : null}
      {report.errorMessage !== null ? (
        <p>Benchmark results are unavailable for this deployment.</p>
      ) : null}
      {data && (
        <>
          <p>
            {data.results.filter((result) => result.passed).length} of {data.results.length}{' '}
            scenarios passed · {data.datasetVersion}
          </p>
          <details>
            <summary>Scenario results and dataset digest</summary>
            <p>
              Dataset SHA-256 <code>{data.datasetSha256}</code>
            </p>
            <ul>
              {data.results.map((result) => (
                <li key={result.id}>
                  {result.id} · {result.passed ? 'Passed' : 'Failed'} · {result.durationMs} ms{' '}
                  {result.failures.join(', ')}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </NexusCard>
  );
}
