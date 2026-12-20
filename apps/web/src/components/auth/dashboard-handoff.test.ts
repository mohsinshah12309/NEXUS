import { it, expect } from 'vitest';

import { offerDashboard, takeDashboard } from './dashboard-handoff';
it('only hands off the initial data once to the same session', () => {
  const data = { jobs: [], pending: [] };
  offerDashboard('a', data);
  expect(takeDashboard('b')).toBeUndefined();
  offerDashboard('a', data);
  expect(takeDashboard('a')).toEqual(data);
  expect(takeDashboard('a')).toBeUndefined();
  offerDashboard('a', undefined);
  expect(takeDashboard('a')).toBeUndefined();
});
