import { expect, it } from 'vitest';

import { loadLocalHttp, runLoad } from './load-test';
it('bounds active work and reports rejection and thrown failure without dropping samples', async () => {
  let active = 0,
    peak = 0;
  const report = await runLoad(
    async (i) => {
      active++;
      peak = Math.max(peak, active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 1));
        if (i === 0) throw new Error('down');
        return i === 1 ? 503 : 200;
      } finally {
        active--;
      }
    },
    20,
    3
  );
  expect(peak).toBeLessThanOrEqual(3);
  expect(report.requests).toBe(20);
  expect(report.errors).toBe(2);
  expect(report.statuses).toEqual({ '0': 1, '503': 1, '200': 18 });
  expect(report.p99Ms).toBeGreaterThanOrEqual(report.p50Ms);
  await expect(loadLocalHttp('https://example.com')).rejects.toThrow('loopback');
});
