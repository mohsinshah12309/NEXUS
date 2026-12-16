import { it, expect, vi } from 'vitest';

import { ReportCache } from './report-cache';
it('isolates tenants, expires reports and retries failed loads', async () => {
  vi.useFakeTimers();
  try {
    const c = new ReportCache<number>();
    let n = 0;
    const load = async (): Promise<number> => ++n;
    expect(await Promise.all(['a', 'a', 'b'].map((k) => c.read(k, load)))).toEqual([1, 1, 2]);
    c.invalidate('a');
    expect(await c.read('a', load)).toBe(3);
    vi.advanceTimersByTime(2001);
    expect(await c.read('b', load)).toBe(4);
    await expect(
      c.read('x', async () => {
        throw Error('offline');
      })
    ).rejects.toThrow();
    expect(await c.read('x', load)).toBe(5);
  } finally {
    vi.useRealTimers();
  }
});
