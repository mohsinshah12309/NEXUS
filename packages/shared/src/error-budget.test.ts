import { expect, it } from 'vitest';

import { errorBudget } from './error-budget';
import { evaluateSli } from './slo';
it('keeps missing and low-volume evidence unknown', () => {
  const empty = evaluateSli(0, 0, 0.995);
  expect(errorBudget(empty, empty, empty)).toMatchObject({
    status: 'insufficient_data',
    consumedFraction: null,
    shortBurnRate: null,
  });
  const low = evaluateSli(2, 0, 0.995);
  expect(errorBudget(low, low, low).status).toBe('insufficient_data');
});
it('requires both burn windows and exposes budget exhaustion without negative remaining units', () => {
  const month = evaluateSli(10000, 9900, 0.995),
    hour = evaluateSli(1000, 900, 0.995),
    short = evaluateSli(100, 90, 0.995);
  expect(errorBudget(month, hour, short)).toMatchObject({
    status: 'burning',
    observedBad: 100,
    remainingBad: 0,
  });
  expect(errorBudget(month, hour, evaluateSli(100, 100, 0.995)).status).toBe('exhausted');
  expect(errorBudget(month, hour, short).overrunBad).toBeCloseTo(50);
  expect(() => errorBudget(month, hour, evaluateSli(100, 100, 0.99))).toThrow('targets');
});
