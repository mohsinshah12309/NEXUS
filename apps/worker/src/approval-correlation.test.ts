import { describe, expect, it } from 'vitest';

import { isApprovalForPlan } from './workflows/approval-correlation';

const now = Date.parse('2026-12-12T10:00:00Z');
const binding = {
  organizationId: 'tenant',
  executionId: 'execution',
  planId: 'plan',
  planVersion: '2026-12-12T09:00:00Z',
};
const decision = {
  ...binding,
  approvalId: 'approval',
  decision: 'approve',
  decidedBy: 'approver',
  decidedAt: '2026-12-12T09:59:00Z',
  expiresAt: '2026-12-12T10:30:00Z',
};

describe('Phase 76 approval correlation', () => {
  it('accepts a matching unexpired decision', () => {
    expect(isApprovalForPlan(decision, binding, now)).toBe(true);
  });
  it.each(['organizationId', 'executionId', 'planId', 'planVersion'] as const)(
    'rejects mismatched %s',
    (field) => {
      expect(isApprovalForPlan({ ...decision, [field]: 'other' }, binding, now)).toBe(false);
    }
  );
  it.each([
    { expiresAt: '2026-12-12T10:00:00Z' },
    { expiresAt: 'not-date' },
    { decidedAt: '2026-12-12T10:01:00Z' },
    { decidedAt: '2026-12-12T08:59:00Z' },
    { expiresAt: '2027-12-12T10:00:00Z' },
    { decidedBy: '' },
    { approvalId: '' },
    { decision: 'revoke' },
  ])('rejects stale or invalid decision fields %j', (patch) => {
    expect(isApprovalForPlan({ ...decision, ...patch }, binding, now)).toBe(false);
  });
  it('rejects uncorrelated legacy and malformed payloads', () => {
    expect(
      isApprovalForPlan({ approvalId: 'old', decision: 'approve', decidedBy: 'user' }, binding, now)
    ).toBe(false);
    expect(isApprovalForPlan(null, binding, now)).toBe(false);
  });
});
