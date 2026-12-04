import { describe, expect, it } from 'vitest';

import {
  ALL_PERMISSIONS,
  NEXUS_DOMAIN_JSON_SCHEMAS,
  ROLE_DEFAULT_PERMISSIONS,
  asAgentId,
  asAgentVersionId,
  asApprovalRequestId,
  asBudgetLimitId,
  asEvaluationCaseId,
  asEvaluationRunId,
  asExecutionId,
  asExecutionStepId,
  asOrganizationId,
  asPermissionId,
  asRoleId,
  asToolId,
  asUserId,
  asWorkflowId,
  asWorkflowVersionId,
  buildWorkflowVisualization,
  canTransitionAgentStatus,
  canTransitionApprovalStatus,
  canTransitionExecutionStatus,
  canTransitionWorkflowStatus,
  computeAgentReadinessScorecard,
  diffWorkflowDefinitions,
  resolvePermissionsForRoles,
  transitionAgentStatus,
  transitionApprovalStatus,
  transitionExecutionStatus,
  transitionWorkflowStatus,
  validateWorkflowDag,
} from './index';

describe('@nexus/shared domain types & transitions', () => {
  describe('branded ID helpers', () => {
    it('should trim and brand non-empty identifiers', () => {
      expect(asOrganizationId(' org-1 ')).toBe('org-1');
      expect(asUserId('user-1')).toBe('user-1');
      expect(asRoleId('role-1')).toBe('role-1');
      expect(asAgentId('agent-1')).toBe('agent-1');
      expect(asAgentVersionId('av-1')).toBe('av-1');
      expect(asToolId('tool-1')).toBe('tool-1');
      expect(asWorkflowId('wf-1')).toBe('wf-1');
      expect(asWorkflowVersionId('wfv-1')).toBe('wfv-1');
      expect(asExecutionId('exec-1')).toBe('exec-1');
      expect(asExecutionStepId('step-1')).toBe('step-1');
      expect(asApprovalRequestId('appr-1')).toBe('appr-1');
      expect(asEvaluationCaseId('case-1')).toBe('case-1');
      expect(asEvaluationRunId('run-1')).toBe('run-1');
      expect(asBudgetLimitId('budget-1')).toBe('budget-1');
    });

    it('should reject empty or whitespace-only identifiers', () => {
      expect(() => asOrganizationId('')).toThrow('OrganizationId');
      expect(() => asAgentId('   ')).toThrow('AgentId');
      expect(() => asExecutionId('\t\n')).toThrow('ExecutionId');
    });
  });

  describe('RBAC default permissions', () => {
    it('should grant viewer read-only permissions and approver approval permissions', () => {
      expect(ROLE_DEFAULT_PERMISSIONS.viewer).toEqual([
        'agents:read',
        'executions:read',
        'workflows:read',
      ]);
      expect(ROLE_DEFAULT_PERMISSIONS.approver).toContain('executions:approve');
      expect(ROLE_DEFAULT_PERMISSIONS.developer).not.toContain('settings:write');
      expect(ROLE_DEFAULT_PERMISSIONS.admin).toContain('settings:write');
      expect(ROLE_DEFAULT_PERMISSIONS.admin).toContain('agents:delete');

      expect(asPermissionId('perm-1')).toBe('perm-1');
      expect(resolvePermissionsForRoles(['admin'])).toEqual(ALL_PERMISSIONS);
      expect(resolvePermissionsForRoles(['viewer', 'approver'])).toEqual([
        'agents:read',
        'executions:read',
        'executions:approve',
        'workflows:read',
      ]);
      expect(resolvePermissionsForRoles(['viewer'])).not.toContain('agents:write');
    });
  });

  describe('Agent status transitions', () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const approver = asUserId('user-admin-1');

    it('should promote draft -> staging -> production with approver', () => {
      const staged = transitionAgentStatus({ status: 'draft', editable: true }, 'staging', {
        timestamp: now,
      });
      expect(staged.ok).toBe(true);
      if (!staged.ok) throw new Error('Expected staged transition');
      expect(staged.state).toEqual({ status: 'staging', editable: false, promotedAt: now });

      const prod = transitionAgentStatus(staged.state, 'production', {
        timestamp: now,
        approvedBy: approver,
      });
      expect(prod.ok).toBe(true);
      if (!prod.ok) throw new Error('Expected production transition');
      expect(prod.state).toEqual({
        status: 'production',
        editable: false,
        promotedAt: now,
        approvedBy: approver,
      });
    });

    it('should block direct draft -> production and missing approvedBy', () => {
      expect(canTransitionAgentStatus('draft', 'production')).toBe(false);
      const direct = transitionAgentStatus({ status: 'draft', editable: true }, 'production', {
        timestamp: now,
        approvedBy: approver,
      });
      expect(direct.ok).toBe(false);

      const missingApprover = transitionAgentStatus(
        { status: 'staging', editable: false, promotedAt: now },
        'production',
        { timestamp: now }
      );
      expect(missingApprover.ok).toBe(false);
    });

    it('should compute readiness scorecard status based on evaluation passRate and prompt injection check', () => {
      const notReady = computeAgentReadinessScorecard({
        status: 'draft',
        budgetLimit: 25,
        modelConfig: {
          provider: 'ollama',
          model: 'llama3.1:8b',
          temperature: 0.1,
          maxTokens: 1024,
        },
      });
      expect(notReady.status).toBe('not_ready');
      expect(notReady.evaluationPassed).toBe(false);
      expect(notReady.blockers.length).toBeGreaterThan(0);

      const stagingReady = computeAgentReadinessScorecard({
        status: 'staging',
        budgetLimit: 25,
        modelConfig: {
          provider: 'ollama',
          model: 'llama3.1:8b',
          temperature: 0.1,
          maxTokens: 1024,
        },
        evaluationSummary: { passRate: 0.9, promptInjectionPassed: true },
      });
      expect(stagingReady.status).toBe('ready_for_staging');
      expect(stagingReady.evaluationPassed).toBe(true);
      expect(stagingReady.blockers).toEqual([]);

      const prodReady = computeAgentReadinessScorecard({
        status: 'production',
        budgetLimit: 25,
        modelConfig: {
          provider: 'ollama',
          model: 'llama3.1:8b',
          temperature: 0.1,
          maxTokens: 1024,
        },
        evaluationSummary: { passRate: 1, promptInjectionPassed: true },
      });
      expect(prodReady.status).toBe('production_ready');
    });
  });

  describe('Workflow status transitions', () => {
    const now = new Date('2026-12-01T00:00:00.000Z');

    it('should allow draft -> active -> archived -> draft and block active -> draft', () => {
      const active = transitionWorkflowStatus({ status: 'draft', editable: true }, 'active', now);
      expect(active.ok).toBe(true);
      if (!active.ok) throw new Error('Expected active transition');

      expect(canTransitionWorkflowStatus('active', 'draft')).toBe(false);
      const backToDraft = transitionWorkflowStatus(active.state, 'draft', now);
      expect(backToDraft.ok).toBe(false);

      const archived = transitionWorkflowStatus(active.state, 'archived', now);
      expect(archived.ok).toBe(true);
    });

    it('should validate acyclic diamond DAGs, reject cycles & unknown deps, and build React Flow graph', () => {
      const a = asAgentId('11111111-1111-4111-8111-111111111111');
      const baseRetry = { maximumAttempts: 5, initialInterval: '1s', backoffCoefficient: 2 };

      const validSteps = [
        {
          stepId: 'triage',
          agentId: a,
          inputMapping: { incident: 'trigger.body' },
          outputMapping: { severity: 'state.severity' },
          dependsOn: [],
          retryPolicy: baseRetry,
          timeout: '30s',
        },
        {
          stepId: 'logs',
          agentId: a,
          inputMapping: {},
          outputMapping: {},
          dependsOn: ['triage'],
          retryPolicy: baseRetry,
          timeout: '30s',
        },
        {
          stepId: 'deployments',
          agentId: a,
          inputMapping: {},
          outputMapping: {},
          dependsOn: ['triage'],
          retryPolicy: baseRetry,
          timeout: '30s',
        },
        {
          stepId: 'plan',
          agentId: a,
          inputMapping: {},
          outputMapping: {},
          dependsOn: ['logs', 'deployments'],
          retryPolicy: baseRetry,
          timeout: '60s',
          compensationAction: 'notify-human',
        },
      ];

      const dag = validateWorkflowDag(validSteps);
      expect(dag.valid).toBe(true);
      if (!dag.valid) throw new Error('Expected valid DAG');
      expect(dag.levels).toEqual({ triage: 0, logs: 1, deployments: 1, plan: 2 });

      const graph = buildWorkflowVisualization(validSteps);
      expect(graph.nodes).toHaveLength(4);
      expect(graph.edges).toHaveLength(4);
      expect(graph.nodes.find((n) => n.id === 'plan')?.position.x).toBe(560);

      // Cycle detection
      const cyclic = validateWorkflowDag([
        {
          stepId: 'step-a',
          agentId: a,
          inputMapping: {},
          outputMapping: {},
          dependsOn: ['step-b'],
          retryPolicy: baseRetry,
          timeout: '30s',
        },
        {
          stepId: 'step-b',
          agentId: a,
          inputMapping: {},
          outputMapping: {},
          dependsOn: ['step-a'],
          retryPolicy: baseRetry,
          timeout: '30s',
        },
      ]);
      expect(cyclic.valid).toBe(false);

      // Unknown dep detection
      const missingDep = validateWorkflowDag([
        {
          stepId: 'only',
          agentId: a,
          inputMapping: {},
          outputMapping: {},
          dependsOn: ['ghost'],
          retryPolicy: baseRetry,
          timeout: '30s',
        },
      ]);
      expect(missingDep.valid).toBe(false);
    });

    it('should compute structural diffs across workflow versions', () => {
      const a = asAgentId('11111111-1111-4111-8111-111111111111');
      const org = asOrganizationId('22222222-2222-4222-8222-222222222222');
      const wfId = asWorkflowId('33333333-3333-4333-8333-333333333333');
      const userId = asUserId('44444444-4444-4444-8444-444444444444');
      const retry = { maximumAttempts: 5, initialInterval: '1s', backoffCoefficient: 2 };
      const nowTs = new Date('2026-12-04T00:00:00.000Z');

      const v1 = {
        id: asWorkflowVersionId('55555555-5555-4555-8555-555555555551'),
        workflowId: wfId,
        organizationId: org,
        versionNumber: 1,
        name: 'Triage Flow',
        description: 'v1 description',
        steps: [
          {
            stepId: 'triage',
            agentId: a,
            inputMapping: {},
            outputMapping: {},
            dependsOn: [],
            retryPolicy: retry,
            timeout: '30s',
          },
        ],
        triggers: [{ type: 'manual' as const, config: {} }],
        createdBy: userId,
        createdAt: nowTs,
      };

      const firstStep = v1.steps[0];
      if (firstStep === undefined) {
        throw new Error('Expected initial step');
      }

      const v2 = {
        ...v1,
        id: asWorkflowVersionId('55555555-5555-4555-8555-555555555552'),
        versionNumber: 2,
        description: 'v2 description',
        steps: [
          {
            ...firstStep,
            timeout: '45s',
          },
          {
            stepId: 'notify',
            agentId: a,
            inputMapping: {},
            outputMapping: {},
            dependsOn: ['triage'],
            retryPolicy: retry,
            timeout: '15s',
          },
        ],
        triggers: [
          { type: 'manual' as const, config: {} },
          { type: 'webhook' as const, config: { source: 'pagerduty' } },
        ],
      };

      const diff = diffWorkflowDefinitions(v1, v2);
      expect(diff.changed).toBe(true);
      expect(diff.metadata.descriptionChanged).toBe(true);
      expect(diff.steps.added.map((s) => s.stepId)).toEqual(['notify']);
      expect(diff.steps.modified[0]?.changedFields).toEqual(['timeout']);
      expect(diff.triggers.added).toHaveLength(1);
    });
  });

  describe('Execution status transitions', () => {
    const t1 = new Date('2026-12-01T00:00:00.000Z');
    const t2 = new Date('2026-12-01T00:00:05.000Z');

    it('should transition pending -> running -> completed and block terminal transitions', () => {
      const running = transitionExecutionStatus({ status: 'pending', queuedAt: t1 }, 'running', {
        timestamp: t1,
      });
      expect(running.ok).toBe(true);
      if (!running.ok) throw new Error('Expected running transition');

      const completed = transitionExecutionStatus(running.state, 'completed', { timestamp: t2 });
      expect(completed.ok).toBe(true);
      if (!completed.ok) throw new Error('Expected completed transition');
      expect(completed.state).toEqual({
        status: 'completed',
        startedAt: t1,
        completedAt: t2,
      });

      expect(canTransitionExecutionStatus('completed', 'failed')).toBe(false);
      expect(
        transitionExecutionStatus(completed.state, 'failed', { timestamp: t2, error: 'late' }).ok
      ).toBe(false);
    });

    it('should reject pending -> completed directly and record error on failed transition', () => {
      expect(canTransitionExecutionStatus('pending', 'completed')).toBe(false);
      const failed = transitionExecutionStatus({ status: 'pending', queuedAt: t1 }, 'failed', {
        timestamp: t2,
        error: 'Validation error',
      });
      expect(failed.ok).toBe(true);
      if (failed.ok && failed.state.status === 'failed') {
        expect(failed.state.error).toBe('Validation error');
      }
    });
  });

  describe('Approval status transitions', () => {
    const t1 = new Date('2026-12-01T00:00:00.000Z');
    const approver = asUserId('user-approver-1');

    it('should transition pending -> approved/rejected/expired and reject terminal re-decisions', () => {
      const approved = transitionApprovalStatus({ status: 'pending', expiresAt: t1 }, 'approved', {
        timestamp: t1,
        decidedBy: approver,
        comment: 'Verified rollback plan',
      });
      expect(approved.ok).toBe(true);
      if (!approved.ok) throw new Error('Expected approved transition');

      expect(canTransitionApprovalStatus('approved', 'rejected')).toBe(false);
      expect(
        transitionApprovalStatus(approved.state, 'rejected', {
          timestamp: t1,
          decidedBy: approver,
        }).ok
      ).toBe(false);

      const expired = transitionApprovalStatus({ status: 'pending', expiresAt: t1 }, 'expired', {
        timestamp: t1,
      });
      expect(expired.ok).toBe(true);
    });

    it('should require decidedBy for approve or reject decisions', () => {
      const missingDecider = transitionApprovalStatus(
        { status: 'pending', expiresAt: t1 },
        'approved',
        { timestamp: t1 }
      );
      expect(missingDecider.ok).toBe(false);
    });
  });

  describe('JSON Schema OpenAPI compatibility', () => {
    it('should expose object schemas with required fields for core domain entities', () => {
      for (const name of [
        'Organization',
        'User',
        'Agent',
        'Execution',
        'ApprovalRequest',
        'CostRecord',
      ]) {
        const schema = NEXUS_DOMAIN_JSON_SCHEMAS[name];
        expect(schema).toBeDefined();
        expect(schema?.type).toBe('object');
        expect(schema?.properties).toBeDefined();
        expect((schema?.required?.length ?? 0) > 0).toBe(true);
      }
    });
  });
});
