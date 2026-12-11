import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  handlers: new Map<string, (value: unknown) => unknown>(),
  condition: vi.fn(),
  activities: {
    triageActivity: vi.fn(),
    investigateActivity: vi.fn(),
    planRemediationActivity: vi.fn(),
    executeRemediationActivity: vi.fn(),
    verifyRecoveryActivity: vi.fn(),
  },
}));
vi.mock('@temporalio/workflow', () => ({
  defineSignal: (name: string): string => name,
  defineQuery: (name: string): string => name,
  setHandler: (name: string, handler: (value: unknown) => unknown): void => {
    state.handlers.set(name, handler);
  },
  proxyActivities: (): typeof state.activities => state.activities,
  patched: (): boolean => true,
  condition: state.condition,
}));

import { IncidentInvestigationWorkflow } from './workflows/incident-investigation.workflow';

const input = {
  organizationId: 'tenant',
  executionId: 'execution',
  incidentId: 'incident',
  title: 'Test',
  description: 'test',
  severity: 'high' as const,
  affectedServices: ['api'],
};
const planVersion = new Date(Date.now() - 1000).toISOString();
const plan = { id: 'plan', createdAt: planVersion, requiresHumanApproval: true };
function signal(decision: string): void {
  state.handlers.get('approvalDecision')?.({
    organizationId: input.organizationId,
    executionId: input.executionId,
    planId: 'plan',
    planVersion,
    approvalId: 'approval',
    decision,
    decidedBy: 'user',
    decidedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
}

describe('Phase 76 approval workflow gates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.handlers.clear();
    state.condition.mockResolvedValue(false);
    state.activities.triageActivity.mockResolvedValue({});
    state.activities.investigateActivity.mockResolvedValue({});
    state.activities.planRemediationActivity.mockResolvedValue({ remediationPlan: plan });
    state.activities.executeRemediationActivity.mockResolvedValue({
      executionResult: { status: 'completed' },
    });
    state.activities.verifyRecoveryActivity.mockResolvedValue({
      recoveryEvidence: { status: 'healthy' },
    });
  });
  it('never overwrites a first accepted rejection with a later approval', async () => {
    state.condition.mockImplementation(async (predicate: () => boolean) => {
      signal('reject');
      signal('approve');
      return predicate();
    });
    expect((await IncidentInvestigationWorkflow(input)).status).toBe('rejected');
    expect(state.activities.executeRemediationActivity).not.toHaveBeenCalled();
  });
  it('ignores signals before a plan is available', async () => {
    state.activities.planRemediationActivity.mockImplementation(async () => {
      signal('approve');
      return { remediationPlan: plan };
    });
    expect((await IncidentInvestigationWorkflow(input)).status).toBe('expired');
    expect(state.activities.executeRemediationActivity).not.toHaveBeenCalled();
  });
  it('does not trust an approval flag in workflow input', async () => {
    expect(
      (await IncidentInvestigationWorkflow({ ...input, approvalStatus: 'approved' })).status
    ).toBe('expired');
    expect(state.activities.executeRemediationActivity).not.toHaveBeenCalled();
  });
  it('forwards only a validated decision and expiry to execution', async () => {
    state.condition.mockImplementation(async (predicate: () => boolean) => {
      signal('approve');
      return predicate();
    });
    expect((await IncidentInvestigationWorkflow(input)).status).toBe('completed');
    expect(state.activities.executeRemediationActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        approvalStatus: 'approved',
        approvalId: 'approval',
        approvalExpiresAt: expect.any(String),
      })
    );
  });
});
