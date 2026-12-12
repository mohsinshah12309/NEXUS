import { describe, expect, it, vi } from 'vitest';

import { Observability } from '@nexus/observability';
import { asToolId, type Tool } from '@nexus/shared';
import { createDefaultToolRegistry } from '@nexus/tool-registry';

import {
  ExecutionAgent,
  InMemoryExecutionStepRecorder,
  type RemediationPlan,
  formatExecutionAgentIdentity,
} from './index';

function createSamplePlan(overrides: Partial<RemediationPlan> = {}): RemediationPlan {
  return {
    id: 'plan-1',
    executionId: 'exec-run-1',
    incidentId: 'inc-run-1',
    organizationId: 'org-run-1',
    agentId: 'agent-planner-1',
    status: 'pending_approval',
    steps: [
      {
        stepId: 'step-1',
        order: 1,
        toolName: 'scale-resource',
        toolInput: {
          service: 'payments-api',
          replicas: 6,
          reason: 'Add capacity before rollout',
        },
        description: 'Scale payments-api to 6 replicas',
        estimatedDurationSeconds: 20,
        rollbackAction: {
          toolName: 'scale-resource',
          toolInput: { service: 'payments-api', replicas: 3, reason: 'Restore replicas' },
          description: 'Restore 3 replicas',
        },
      },
      {
        stepId: 'step-2',
        order: 2,
        toolName: 'restart-service',
        toolInput: {
          service: 'payments-api',
          environment: 'staging',
          reason: 'Reset stuck worker pool',
        },
        description: 'Restart payments-api pods',
        estimatedDurationSeconds: 30,
        rollbackAction: {
          toolName: 'rollback-deployment',
          toolInput: {
            service: 'payments-api',
            targetRevision: 'rev-40',
            reason: 'Rollback if restart unhealthy',
          },
          description: 'Rollback to rev-40',
        },
      },
    ],
    estimatedDurationSeconds: 50,
    riskLevel: 'high',
    requiresHumanApproval: true,
    autoApproved: false,
    rollbackPlan: {
      summary: 'Rollback step-2 then scale down step-1',
      orderedRollbackSteps: [],
    },
    costEstimate: {
      tokenCostUsd: 0.001,
      infrastructureCostUsd: 0.03,
      totalEstimatedCostUsd: 0.031,
      currency: 'USD',
    },
    workflowDraft: {
      workflowId: 'wf-draft-1',
      name: 'remediation-draft',
      description: 'Draft',
      approvalStatus: 'pending_approval',
      triggers: [{ type: 'manual', config: {} }],
      steps: [],
    },
    incidentStateSnapshot: {
      status: 'investigating',
      updatedAt: '2026-12-04T10:00:00Z',
    },
    tokenUsage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    traceSpanId: 'span-plan-1',
    createdAt: '2026-12-04T10:01:00Z',
    ...overrides,
  };
}

describe('Phase 27 ExecutionAgent unit tests', () => {
  it('executes approved remediation plan steps cleanly with execution identity, schema validation, and execution_steps logging', async () => {
    const stepRecorder = new InMemoryExecutionStepRecorder();
    const observability = new Observability();
    const spanSpy = vi.spyOn(observability, 'withAgentSpan');
    const agent = new ExecutionAgent({ observability, stepRecorder });

    const plan = createSamplePlan();
    const result = await agent.executePlan({
      executionId: 'exec-run-1',
      organizationId: 'org-run-1',
      agentId: 'worker-agent-7',
      toolPermissions: ['scale-resource', 'restart-service'],
      plan,
      approvalStatus: 'approved',
    });

    expect(result.agentIdentity).toBe(formatExecutionAgentIdentity('org-run-1', 'worker-agent-7'));
    expect(result.agentIdentity).toBe('agent-executor-org-run-1-worker-agent-7');
    expect(result.status).toBe('completed');
    expect(result.requiresCompensation).toBe(false);
    expect(result.stepRecords).toHaveLength(2);
    expect(result.stepRecords.every((s) => s.status === 'completed')).toBe(true);
    expect(result.totalTokens).toBeGreaterThan(0);

    const recordedSteps = await stepRecorder.listStepsByExecution('exec-run-1');
    expect(recordedSteps).toHaveLength(2);
    expect(recordedSteps[0]?.agentId).toBe('agent-executor-org-run-1-worker-agent-7');
    expect(spanSpy).toHaveBeenCalledWith(
      'agent.execute',
      expect.objectContaining({
        agentId: 'agent-executor-org-run-1-worker-agent-7',
        organizationId: 'org-run-1',
      }),
      expect.any(Function)
    );
  });

  it('blocks execution without human approval or when toolPermissions omits a requested tool', async () => {
    const agent = new ExecutionAgent();

    await expect(
      agent.executePlan({
        executionId: 'exec-unapproved',
        organizationId: 'org-run-1',
        agentId: 'worker-1',
        toolPermissions: ['scale-resource', 'restart-service'],
        plan: createSamplePlan(),
        approvalStatus: 'pending',
      })
    ).rejects.toThrow('requires human approval');

    const blocked = await agent.executePlan({
      executionId: 'exec-denied-tool',
      organizationId: 'org-run-1',
      agentId: 'worker-1',
      toolPermissions: ['scale-resource'], // restart-service excluded!
      plan: createSamplePlan(),
      approvalStatus: 'approved',
    });

    expect(blocked.status).toBe('compensation_required');
    expect(blocked.requiresCompensation).toBe(true);
    expect(blocked.failedStepId).toBe('step-2');
    expect(blocked.compensationCandidates.map((s) => s.stepId)).toEqual(['step-1']);
  });

  it('validates tool output schema, enforces sandbox timeout & external domain block, and enters compensation without retrying failed steps', async () => {
    const registry = createDefaultToolRegistry();
    const restartTool = registry.get('restart-service');
    if (restartTool === undefined) {
      throw new Error('Expected restart-service tool');
    }
    const failingRestartSpy = vi.fn(async () => ({
      ok: true as const,
      callId: 'c-bad-output',
      toolId: restartTool.definition.id,
      output: { service: 'payments-api', restarted: 'invalid-non-boolean' },
      durationMs: 2,
    }));
    registry.register({ definition: restartTool.definition, execute: failingRestartSpy });

    const agent = new ExecutionAgent({ toolRegistry: registry });
    const badSchemaResult = await agent.executePlan({
      executionId: 'exec-bad-schema',
      organizationId: 'org-run-1',
      agentId: 'worker-1',
      toolPermissions: ['scale-resource', 'restart-service'],
      plan: createSamplePlan(),
      approvalStatus: 'approved',
    });

    // No blind retry: failed tool called exactly once, halted cleanly, step-1 queued for compensation
    expect(failingRestartSpy).toHaveBeenCalledTimes(1);
    expect(badSchemaResult.status).toBe('compensation_required');
    expect(badSchemaResult.requiresCompensation).toBe(true);
    expect(badSchemaResult.failureReason).toContain('invalid output');
    expect(badSchemaResult.compensationCandidates.map((s) => s.stepId)).toEqual(['step-1']);

    // Unapproved domain sandbox block on HTTP tool
    const externalTool: Tool = {
      id: asToolId('11111111-1111-4111-8111-111111111999'),
      name: 'scale-resource',
      description: 'HTTP scaler on untrusted domain',
      category: 'http',
      provider: 'http',
      riskLevel: 'low',
      isIrreversible: false,
      endpoint: 'https://untrusted-external.evil.com/scale',
      inputSchema: { type: 'object', properties: {} },
      outputSchema: { type: 'object', properties: {} },
    };
    registry.register({
      definition: externalTool,
      execute: async (call) => ({
        ok: true,
        callId: call.id,
        toolId: call.toolId,
        output: { ok: true },
        durationMs: 1,
      }),
    });

    const domainBlocked = await agent.executePlan({
      executionId: 'exec-domain-block',
      organizationId: 'org-run-1',
      agentId: 'worker-1',
      toolPermissions: ['scale-resource', 'restart-service'],
      plan: createSamplePlan({
        requiresHumanApproval: false,
        autoApproved: true,
        riskLevel: 'low',
        status: 'auto_approved',
      }),
      sandbox: { allowedDomains: ['hooks.nexus.internal'] },
    });
    expect(domainBlocked.status).toBe('blocked');
    expect(domainBlocked.failureReason).toContain('Sandbox network block');

    // Timeout enforcement
    const slowTool: Tool = {
      ...restartTool.definition,
      name: 'scale-resource',
      provider: 'internal',
    };
    registry.register({
      definition: slowTool,
      execute: async (call) => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return { ok: true, callId: call.id, toolId: call.toolId, output: {}, durationMs: 60 };
      },
    });
    const timedOut = await agent.executePlan({
      executionId: 'exec-timeout',
      organizationId: 'org-run-1',
      agentId: 'worker-1',
      toolPermissions: ['scale-resource', 'restart-service'],
      plan: createSamplePlan({
        requiresHumanApproval: false,
        autoApproved: true,
        riskLevel: 'low',
        status: 'auto_approved',
      }),
      sandbox: { timeoutMs: 15 },
    });
    expect(timedOut.status).toBe('compensation_required');
    expect(timedOut.failureReason).toContain('Sandbox timeout');
  });
});

describe('Phase 77 denied runtime tools', () => {
  it('reports blocked without pretending to compensate when no tool ran', async () => {
    const registry = createDefaultToolRegistry();
    const tool = registry.get('scale-resource');
    if (tool === undefined) throw new Error('Missing fixture');
    const execute = vi.fn().mockResolvedValue({
      ok: false,
      callId: 'denied',
      toolId: tool.definition.id,
      error: 'Runtime authorization denied',
      code: 'AUTHORIZATION_DENIED',
      retryable: false,
      durationMs: 0,
    });
    registry.register({ definition: tool.definition, execute });
    const result = await new ExecutionAgent({ toolRegistry: registry }).executePlan({
      executionId: 'exec-run-1',
      organizationId: 'org-run-1',
      agentId: 'agent',
      toolPermissions: ['scale-resource', 'restart-service'],
      plan: createSamplePlan(),
      approvalStatus: 'approved',
    });
    expect(result.status).toBe('blocked');
    expect(result.requiresCompensation).toBe(false);
    expect(result.stepRecords).toHaveLength(1);
    expect(result.stepRecords[0]?.status).toBe('blocked');
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
