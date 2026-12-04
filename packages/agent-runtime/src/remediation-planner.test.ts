import { describe, expect, it } from 'vitest';

import type { LLMCompletionRequest, LLMCompletionResponse, LLMProvider } from '@nexus/ai-core';

import {
  InMemoryExecutionStepRecorder,
  InMemoryRemediationWorkflowRecorder,
  RemediationPlanner,
  type RootCauseAnalysisResult,
} from './index';

function createSampleRcaResult(): RootCauseAnalysisResult {
  return {
    executionId: 'exec-plan-1',
    incidentId: 'inc-plan-1',
    organizationId: 'org-plan-1',
    agentId: 'agent-rca-1',
    hypotheses: [
      {
        cause: 'rev-42 introduced DB pool leak',
        evidence: {
          logSnippets: ['FATAL: remaining connection slots are reserved'],
          deploymentTimestamps: ['2026-12-04T09:00:00Z'],
          runbookReferences: ['runbooks/db-pool.md'],
        },
        confidence: 0.93,
        confidenceExplanation: 'Matches error spike onset at rev-42 deployment.',
        suggestedRemediation: 'Scale worker pods then roll back to rev-41.',
      },
    ],
    topHypothesis: {
      cause: 'rev-42 introduced DB pool leak',
      evidence: {
        logSnippets: ['FATAL: remaining connection slots are reserved'],
        deploymentTimestamps: ['2026-12-04T09:00:00Z'],
        runbookReferences: ['runbooks/db-pool.md'],
      },
      confidence: 0.93,
      confidenceExplanation: 'Matches error spike onset at rev-42 deployment.',
      suggestedRemediation: 'Scale worker pods then roll back to rev-41.',
    },
    humanReadableSummary: 'Roll back checkout-service from rev-42 to rev-41.',
    benchmarkRecordId: 'bench-1',
    tokenUsage: { inputTokens: 100, outputTokens: 60, totalTokens: 160 },
    traceSpanId: 'span-rca-1',
    completedAt: '2026-12-04T09:05:00Z',
  };
}

describe('Phase 24 RemediationPlanner unit tests', () => {
  it('builds an ordered high-risk RemediationPlan with per-step rollback, workflow draft, cost estimate, and human approval gate', async () => {
    const stepRecorder = new InMemoryExecutionStepRecorder();
    const workflowRecorder = new InMemoryRemediationWorkflowRecorder();
    const llmProvider: LLMProvider = {
      name: 'mock',
      complete: async (request: LLMCompletionRequest): Promise<LLMCompletionResponse> => ({
        content: JSON.stringify({
          steps: [
            {
              stepId: 'step-2',
              order: 2,
              toolName: 'rollback-deployment',
              toolInput: {
                service: 'checkout-service',
                targetRevision: 'rev-41',
                reason: 'Restore clean connection handling',
              },
              description: 'Roll back checkout-service to rev-41',
              estimatedDurationSeconds: 90,
              rollbackAction: {
                toolName: 'rollback-deployment',
                toolInput: {
                  service: 'checkout-service',
                  targetRevision: 'rev-42',
                  reason: 'Restore rev-42 if rev-41 fails health checks',
                },
                description: 'Re-deploy rev-42 if rev-41 health check fails',
              },
            },
            {
              stepId: 'step-1',
              order: 1,
              toolName: 'scale-resource',
              toolInput: {
                service: 'checkout-service',
                replicas: 6,
                reason: 'Absorb queued checkout traffic before rollback',
              },
              description: 'Scale checkout-service to 6 replicas',
              estimatedDurationSeconds: 30,
              rollbackAction: {
                toolName: 'scale-resource',
                toolInput: {
                  service: 'checkout-service',
                  replicas: 3,
                  reason: 'Restore baseline 3 replicas',
                },
                description: 'Scale checkout-service back down to 3 replicas',
              },
            },
          ],
          rollbackSummary: 'Reverse rollback-deployment then restore replica count to 3.',
          declaredRiskLevel: 'medium',
        }),
        provider: 'mock',
        model: request.config?.model ?? 'mock',
        usage: { inputTokens: 180, outputTokens: 140, totalTokens: 320 },
        durationMs: 12,
      }),
    };

    const planner = new RemediationPlanner({
      llmProvider,
      stepRecorder,
      workflowRecorder,
    });

    const plan = await planner.createPlan({
      executionId: 'exec-plan-1',
      incidentId: 'inc-plan-1',
      organizationId: 'org-plan-1',
      agentId: 'agent-planner-1',
      title: 'Checkout 502 spike',
      incidentStatus: 'investigating',
      incidentUpdatedAt: '2026-12-04T09:04:00Z',
      rca: createSampleRcaResult(),
      autoApproveLowRisk: true,
      modelConfig: { model: 'mock' },
    });

    // Sorted by order 1 -> 2, rollback reversed (step-2 then step-1)
    expect(plan.steps.map((s) => s.stepId)).toEqual(['step-1', 'step-2']);
    expect(plan.rollbackPlan.orderedRollbackSteps.map((r) => r.forStepId)).toEqual([
      'step-2',
      'step-1',
    ]);
    expect(plan.estimatedDurationSeconds).toBe(120);
    // rollback-deployment overrides declared medium -> high risk requiring human approval
    expect(plan.riskLevel).toBe('high');
    expect(plan.requiresHumanApproval).toBe(true);
    expect(plan.autoApproved).toBe(false);
    expect(plan.status).toBe('pending_approval');

    // Cost estimate includes token + infrastructure cost
    expect(plan.costEstimate.currency).toBe('USD');
    expect(plan.costEstimate.tokenCostUsd).toBeGreaterThan(0);
    expect(plan.costEstimate.infrastructureCostUsd).toBeGreaterThan(0);
    expect(plan.costEstimate.totalEstimatedCostUsd).toBeCloseTo(
      plan.costEstimate.tokenCostUsd + plan.costEstimate.infrastructureCostUsd,
      6
    );

    // Stored as pending-approval workflow draft and in execution_steps
    const workflow = await workflowRecorder.getPlannedWorkflow(plan.workflowDraft.workflowId);
    expect(workflow?.approvalStatus).toBe('pending_approval');
    expect(workflow?.steps).toHaveLength(2);

    const steps = await stepRecorder.listStepsByExecution('exec-plan-1');
    expect(steps).toHaveLength(1);
    expect(steps[0]?.stepName).toBe('remediation_plan');

    // Freshness check succeeds when unchanged, invalidates if incident changed during review
    expect(
      planner.validatePlanFreshness({
        plan,
        currentIncidentStatus: 'investigating',
        currentIncidentUpdatedAt: '2026-12-04T09:04:00Z',
      }).valid
    ).toBe(true);

    const invalidated = planner.validatePlanFreshness({
      plan,
      currentIncidentStatus: 'resolved',
      currentIncidentUpdatedAt: '2026-12-04T09:06:00Z',
    });
    expect(invalidated.valid).toBe(false);
    expect(invalidated.plan.status).toBe('invalidated');
  });

  it('auto-approves strictly low-risk scaling plans when autoApproveLowRisk=true', async () => {
    const llmProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          steps: [
            {
              stepId: 'step-scale',
              order: 1,
              toolName: 'scale-resource',
              toolInput: { service: 'worker', replicas: 4, reason: 'Scale up slowly' },
              description: 'Scale worker pool',
              estimatedDurationSeconds: 20,
              rollbackAction: {
                toolName: 'scale-resource',
                toolInput: { service: 'worker', replicas: 2, reason: 'Scale back' },
                description: 'Restore 2 replicas',
              },
            },
          ],
          rollbackSummary: 'Restore replica count to 2.',
          declaredRiskLevel: 'low',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 80, outputTokens: 50, totalTokens: 130 },
        durationMs: 5,
      }),
    };

    const planner = new RemediationPlanner({ llmProvider });
    const plan = await planner.createPlan({
      executionId: 'exec-low-risk',
      incidentId: 'inc-low-risk',
      organizationId: 'org-1',
      agentId: 'agent-1',
      title: 'Gradual queue growth',
      incidentStatus: 'open',
      incidentUpdatedAt: '2026-12-04T09:00:00Z',
      rca: createSampleRcaResult(),
      autoApproveLowRisk: true,
      modelConfig: { model: 'mock' },
    });

    expect(plan.riskLevel).toBe('low');
    expect(plan.autoApproved).toBe(true);
    expect(plan.requiresHumanApproval).toBe(false);
    expect(plan.status).toBe('auto_approved');
  });

  it('rejects planner output that omits rollbackAction on any step', async () => {
    const llmProvider: LLMProvider = {
      name: 'mock',
      complete: async () => ({
        content: JSON.stringify({
          steps: [
            {
              stepId: 'step-1',
              order: 1,
              toolName: 'restart-service',
              toolInput: { service: 'api', environment: 'staging', reason: 'Restart' },
              description: 'Restart API',
              estimatedDurationSeconds: 30,
            },
          ],
          rollbackSummary: 'None',
        }),
        provider: 'mock',
        model: 'mock',
        usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60 },
        durationMs: 3,
      }),
    };

    const planner = new RemediationPlanner({ llmProvider });
    await expect(
      planner.createPlan({
        executionId: 'exec-bad-plan',
        incidentId: 'inc-bad-plan',
        organizationId: 'org-1',
        agentId: 'agent-1',
        title: 'Missing rollback check',
        incidentStatus: 'open',
        incidentUpdatedAt: '2026-12-04T09:00:00Z',
        rca: createSampleRcaResult(),
        modelConfig: { model: 'mock' },
      })
    ).rejects.toThrow('Zod schema validation');
  });
});
