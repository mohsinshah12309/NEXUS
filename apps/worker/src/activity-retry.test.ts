import { describe, expect, it, vi } from 'vitest';

import { ExecutionAgent, type RemediationPlan } from '@nexus/agent-runtime';

import { createIncidentActivities } from './activities/incident.activities';

const input = {
  executionId: 'retry-execution',
  incidentId: 'retry-incident',
  organizationId: 'retry-tenant',
  title: 'Timeout',
  description: 'Retry classification',
  severity: 'high' as const,
  affectedServices: ['api'],
};
const plan: RemediationPlan = {
  id: 'plan',
  executionId: input.executionId,
  incidentId: input.incidentId,
  organizationId: input.organizationId,
  agentId: 'planner',
  status: 'pending_approval',
  steps: [
    {
      stepId: 'step',
      order: 1,
      toolName: 'restart-service',
      toolInput: { service: 'api' },
      description: 'Restart',
      estimatedDurationSeconds: 10,
      rollbackAction: {
        toolName: 'restart-service',
        toolInput: { service: 'api' },
        description: 'Recover',
      },
    },
  ],
  estimatedDurationSeconds: 0,
  riskLevel: 'high',
  requiresHumanApproval: true,
  autoApproved: false,
  rollbackPlan: { summary: 'No steps', orderedRollbackSteps: [] },
  costEstimate: {
    tokenCostUsd: 0,
    infrastructureCostUsd: 0,
    totalEstimatedCostUsd: 0,
    currency: 'USD',
  },
  workflowDraft: {
    workflowId: 'draft',
    name: 'Draft',
    description: 'Test',
    approvalStatus: 'pending_approval',
    triggers: [],
    steps: [],
  },
  incidentStateSnapshot: { status: 'investigating', updatedAt: '2026-12-12T00:00:00Z' },
  tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  traceSpanId: 'trace',
  createdAt: '2026-12-12T00:00:00Z',
};

describe('Phase 73 activity failure classification', () => {
  it('does not retry missing immutable plan input', async () => {
    const activities = createIncidentActivities({ executionAgent: new ExecutionAgent() });
    await expect(activities.executeRemediationActivity(input)).rejects.toMatchObject({
      nonRetryable: true,
      type: 'NexusInvalidActivityInput',
    });
  });
  it.each(['pending', 'rejected', 'expired', 'revoked'] as const)(
    'rejects %s approval without invoking the executor',
    async (approvalStatus) => {
      const executionAgent = new ExecutionAgent();
      const execute = vi.spyOn(executionAgent, 'executePlan');
      const activities = createIncidentActivities({ executionAgent });
      await expect(
        activities.executeRemediationActivity({ ...input, remediationPlan: plan, approvalStatus })
      ).rejects.toMatchObject({
        nonRetryable: true,
        type: 'NexusPolicyDenied',
      });
      expect(execute).not.toHaveBeenCalled();
    }
  );
  it('rejects an invalidated plan even when approval was previously granted', async () => {
    const activities = createIncidentActivities({ executionAgent: new ExecutionAgent() });
    await expect(
      activities.executeRemediationActivity({
        ...input,
        remediationPlan: { ...plan, status: 'invalidated' },
        approvalStatus: 'approved',
      })
    ).rejects.toMatchObject({
      nonRetryable: true,
      type: 'NexusPolicyDenied',
    });
  });
  it('preserves transient storage failures for Temporal retry', async () => {
    const failure = new Error('temporary storage outage');
    const activities = createIncidentActivities({
      historyStore: {
        findCompletedStep: vi.fn().mockRejectedValue(failure),
        saveCompletedStep: vi.fn(),
      },
    });
    await expect(activities.triageActivity(input)).rejects.toBe(failure);
  });
});
