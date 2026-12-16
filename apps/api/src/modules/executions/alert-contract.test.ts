import { randomUUID } from 'node:crypto';

import { expect, it } from 'vitest';

import { alertPage } from './slo.controller';
it('rejects unknown states, leaked fields and oversized pages', () => {
  const row = {
    id: randomUUID(),
    organizationId: randomUUID(),
    kind: 'availability',
    status: 'pending',
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  expect(alertPage.parse([row])).toEqual([row]);
  for (const rows of [
    [{ ...row, status: 'unknown' }],
    [{ ...row, secret: 'hidden' }],
    Array(101).fill(row),
  ])
    expect(alertPage.safeParse(rows).success).toBe(false);
});
