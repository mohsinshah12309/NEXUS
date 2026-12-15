import { expect, it } from 'vitest';

import { workerCapacity } from './capacity';
it('assigns distinct replica identities and validates bounded slots and drain deadlines', () => {
  const a = workerCapacity({}),
    b = workerCapacity({});
  expect(a.identity).not.toBe(b.identity);
  expect(a.maxConcurrentActivityTaskExecutions).toBe(8);
  expect(a.shutdownForceTime).toBeGreaterThan(a.shutdownGraceTime);
  expect(workerCapacity({ WORKER_ACTIVITY_SLOTS: '2', WORKER_DRAIN_MS: '1000' })).toMatchObject({
    maxConcurrentActivityTaskExecutions: 2,
    shutdownGraceTime: 1000,
    shutdownForceTime: 11000,
  });
  for (const value of ['0', '101', 'NaN', '2.5'])
    expect(() => workerCapacity({ WORKER_ACTIVITY_SLOTS: value })).toThrow();
});
