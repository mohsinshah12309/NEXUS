import { describe, expect, it, vi } from 'vitest';

import {
  CompensationEngine,
  InMemoryCompensationDeadLetterSink,
  InMemoryExecutionStepRecorder,
  classifyOperationReversibility,
  validateIrreversibleOperationApproval,
} from './index';

describe('Phase 31 Compensation & Rollback Engine (Saga Pattern)', () => {
  it('reverses completed operations in strict LIFO order across create-draft-ticket, reserve-resource, and update-record when step 3 fails', async () => {
    const executionOrder: string[] = [];
    const stepRecorder = new InMemoryExecutionStepRecorder();
    const engine = new CompensationEngine({ stepRecorder });

    // Step 1: create-draft-ticket -> delete-draft
    engine.push({
      executionId: 'exec-saga-1',
      organizationId: 'org-1',
      stepId: 'step-1',
      operationType: 'create-draft-ticket',
      input: { title: 'Outage mitigation' },
      output: { ticketId: 'TKT-101' },
      compensate: async (ctx): Promise<unknown> => {
        executionOrder.push(`step-1:${ctx.operationId}`);
        return { deletedTicketId: 'TKT-101' };
      },
    });

    // Step 2: update-record -> restore-previous-value
    engine.push({
      executionId: 'exec-saga-1',
      organizationId: 'org-1',
      stepId: 'step-2',
      operationType: 'update-record',
      input: { service: 'checkout', replicas: 8 },
      previousState: { replicas: 3 },
      output: { replicas: 8 },
      compensate: async (ctx): Promise<unknown> => {
        executionOrder.push(`step-2:${ctx.operationId}`);
        return { restored: ctx.previousState };
      },
    });

    // Simulate step 3 failing before pushing to stack (only steps 1 & 2 succeeded)
    const report = await engine.rollback({
      executionId: 'exec-saga-1',
      organizationId: 'org-1',
      triggeredBy: 'agent-executor-org-1-worker-1',
      failureReason: 'Step 3 failed: downstream gateway timeout',
      stepRecorder,
    });

    expect(report.status).toBe('compensated');
    expect(report.compensatedStepIds).toEqual(['step-2', 'step-1']);
    expect(executionOrder[0]?.startsWith('step-2:')).toBe(true);
    expect(executionOrder[1]?.startsWith('step-1:')).toBe(true);
    expect(engine.getStack()).toHaveLength(0);

    // Default compensation action mappings verified
    expect(report.auditTrail[0]?.compensationAction).toBe('restore-previous-value');
    expect(report.auditTrail[1]?.compensationAction).toBe('delete-draft');
    expect(report.auditTrail[0]?.triggeredBy).toBe('agent-executor-org-1-worker-1');
    expect(report.auditTrail[0]?.compensatedAt).toBeTruthy();

    // Steps persisted to execution_steps recorder
    expect(stepRecorder.allSteps()).toHaveLength(2);
    expect(classifyOperationReversibility('reserve-resource').defaultCompensationAction).toBe(
      'release-reservation'
    );
  });

  it('flags send-email as irreversible, skips fake rollback with warning, and enforces stronger dual approval', async () => {
    const engine = new CompensationEngine();
    const stepRecorder = new InMemoryExecutionStepRecorder();

    engine.push({
      executionId: 'exec-saga-irrev',
      organizationId: 'org-1',
      stepId: 'step-1-reserve',
      operationType: 'reserve-resource',
      input: { nodeGroup: 'pool-a' },
      output: { reservationId: 'res-42' },
    });

    engine.push({
      executionId: 'exec-saga-irrev',
      organizationId: 'org-1',
      stepId: 'step-2-email',
      operationType: 'send-email',
      input: { to: 'oncall@acme.dev', subject: 'Incident notice' },
      output: { messageId: 'msg-99' },
    });

    // Flagged proactively before rollback
    const warnings = engine.listIrreversibleWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.operationType).toBe('send-email');

    // Stronger approval validation rejects single approval for irreversible ops, allows 2+ approvals
    const singleApproval = validateIrreversibleOperationApproval({
      organizationId: 'org-1',
      actorId: 'user-1',
      operationType: 'send-email',
      resource: 'oncall@acme.dev',
      riskLevel: 'high',
      approvalsGranted: 1,
    });
    expect(singleApproval.allowed).toBe(false);
    expect(singleApproval.irreversible).toBe(true);
    expect(singleApproval.requiredApprovals).toBe(2);

    const dualApproval = validateIrreversibleOperationApproval({
      organizationId: 'org-1',
      actorId: 'user-1',
      operationType: 'send-email',
      resource: 'oncall@acme.dev',
      riskLevel: 'high',
      approvalsGranted: 2,
    });
    expect(dualApproval.allowed).toBe(true);

    // Rollback skips send-email with warning while still compensating reserve-resource
    const report = await engine.rollback({
      executionId: 'exec-saga-irrev',
      organizationId: 'org-1',
      triggeredBy: 'operator-1',
      failureReason: 'Step 3 failed',
      stepRecorder,
    });

    expect(report.status).toBe('compensated_with_warnings');
    expect(report.skippedIrreversibleStepIds).toEqual(['step-2-email']);
    expect(report.compensatedStepIds).toEqual(['step-1-reserve']);
    expect(report.warnings).toHaveLength(1);
    expect(report.auditTrail[0]?.status).toBe('irreversible_skipped');
    expect(report.auditTrail[1]?.compensationAction).toBe('release-reservation');
  });

  it('routes failed compensation to Dead Letter Queue and fires human alert without halting older rollbacks', async () => {
    const dlqSink = new InMemoryCompensationDeadLetterSink();
    const notifyCompensationFailure = vi.fn().mockResolvedValue(undefined);
    const stepRecorder = new InMemoryExecutionStepRecorder();
    const engine = new CompensationEngine({ stepRecorder });

    engine.push({
      executionId: 'exec-saga-dlq',
      organizationId: 'org-dlq',
      stepId: 'step-1',
      operationType: 'create-draft-ticket',
      input: { title: 'Draft' },
      output: { ticketId: 'T1' },
    });

    engine.push({
      executionId: 'exec-saga-dlq',
      organizationId: 'org-dlq',
      stepId: 'step-2',
      operationType: 'reserve-resource',
      input: { pool: 'gpu-1' },
      output: { lease: 'L1' },
      compensate: async (): Promise<unknown> => {
        throw new Error('Reservation lock manager unreachable');
      },
    });

    const report = await engine.rollback({
      executionId: 'exec-saga-dlq',
      organizationId: 'org-dlq',
      triggeredBy: 'agent-executor-org-dlq-w1',
      failureReason: 'Step 3 failed',
      stepRecorder,
      deadLetterSink: dlqSink,
      alertNotifier: { notifyCompensationFailure },
    });

    expect(report.status).toBe('partial_failure_dlq');
    expect(report.failedStepIds).toEqual(['step-2']);
    expect(report.compensatedStepIds).toEqual(['step-1']);
    expect(report.dlqEntries).toHaveLength(1);
    expect(dlqSink.getItems()[0]?.failureReason).toContain('Reservation lock manager unreachable');
    expect(notifyCompensationFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        executionId: 'exec-saga-dlq',
        stepId: 'step-2',
        severity: 'critical',
      })
    );
  });
});
