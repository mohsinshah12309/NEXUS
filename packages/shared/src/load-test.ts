import { z } from 'zod';
export interface LoadReport {
  readonly requests: number;
  readonly concurrency: number;
  readonly errors: number;
  readonly durationMs: number;
  readonly throughputPerSecond: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly statuses: Readonly<Record<string, number>>;
}
export async function runLoad(
  operation: (index: number) => Promise<number>,
  requests = 100,
  concurrency = 4
): Promise<LoadReport> {
  z.number().int().min(1).max(5000).parse(requests);
  z.number().int().min(1).max(64).parse(concurrency);
  const latencies: number[] = [],
    statuses: Record<string, number> = {};
  let next = 0,
    errors = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: Math.min(concurrency, requests) }, async () => {
      while (next < requests) {
        const index = next++,
          begin = performance.now();
        let status = 0;
        try {
          status = await operation(index);
        } catch {
          /* failure included below */
        }
        if (status < 200 || status >= 300) errors++;
        statuses[String(status)] = (statuses[String(status)] ?? 0) + 1;
        latencies.push(performance.now() - begin);
      }
    })
  );
  latencies.sort((a, b) => a - b);
  const durationMs = performance.now() - started;
  const percentile = (p: number): number =>
    latencies[Math.max(0, Math.ceil(latencies.length * p) - 1)] ?? 0;
  return {
    requests,
    concurrency,
    errors,
    durationMs,
    throughputPerSecond: requests / (durationMs / 1000),
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    statuses,
  };
}
export async function loadLocalHttp(
  raw: string,
  requests = 100,
  concurrency = 4,
  token?: string
): Promise<LoadReport> {
  const url = new URL(raw);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username !== '' ||
    url.password !== ''
  )
    throw new Error('Load target must be a literal loopback URL');
  return runLoad(
    async () => {
      const response = await fetch(url, {
        redirect: 'error',
        headers: token === undefined ? {} : { authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      return response.status;
    },
    requests,
    concurrency
  );
}
