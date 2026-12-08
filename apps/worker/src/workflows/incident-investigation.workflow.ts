/**
 * @nexus/worker - Deterministic IncidentInvestigationWorkflow
 * Phase 18: Temporal Workflow Orchestration
 */

import { condition, defineSignal, proxyActivities, setHandler } from '@temporalio/workflow';

import type { ActivityStageResult, IncidentWorkflowInput } from '../activities/incident.activities';

export type { ActivityStageResult, IncidentWorkflowInput };

export interface ApprovalSignalPayload {
  readonly approvalId: string;
  readonly decision: 'approve' | 'reject' | 'expired';
  readonly decidedBy: string;
  readonly comment?: string | undefined;
}

export const approvalDecisionSignal = defineSignal<[ApprovalSignalPayload]>('approvalDecision');

export interface IncidentWorkflowResult {
  readonly incidentId: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly status: 'completed' | 'rejected' | 'expired';
  readonly approvalDecision?: ApprovalSignalPayload | undefined;
  readonly stages: {
    readonly triage: ActivityStageResult;
    readonly investigate: ActivityStageResult;
    readonly planRemediation: ActivityStageResult;
    readonly executeRemediation?: ActivityStageResult | undefined;
    readonly verifyRecovery?: ActivityStageResult | undefined;
  };
}

const activities = proxyActivities<{
  triageActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  investigateActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  planRemediationActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  executeRemediationActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
  verifyRecoveryActivity(input: IncidentWorkflowInput): Promise<ActivityStageResult>;
}>({
  startToCloseTimeout: '30 seconds',
  scheduleToCloseTimeout: '5 minutes',
  heartbeatTimeout: '60 seconds',
  retry: {
    maximumAttempts: 5,
    initialInterval: '1 second',
    backoffCoefficient: 2,
  },
});

/**
 * Deterministic Temporal workflow coordinating incident triage, investigation,
 * remediation planning, execution, and recovery verification.
 */
export async function IncidentInvestigationWorkflow(
  input: IncidentWorkflowInput & {
    readonly requireApproval?: boolean | undefined;
    readonly parallelCollaboration?: boolean | undefined;
  }
): Promise<IncidentWorkflowResult> {
  let decision: ApprovalSignalPayload | undefined;
  setHandler(approvalDecisionSignal, (payload) => {
    decision = payload;
  });

  // Run Triage & Investigation in parallel by default so independent agents collaborate faster
  let triage: ActivityStageResult;
  let investigate: ActivityStageResult;
  if (input.parallelCollaboration === false) {
    triage = await activities.triageActivity(input);
    investigate = await activities.investigateActivity({
      ...input,
      ...(triage.triageResult !== undefined ? { triageResult: triage.triageResult } : {}),
    });
  } else {
    [triage, investigate] = await Promise.all([
      activities.triageActivity(input),
      activities.investigateActivity(input),
    ]);
  }

  const planRemediation = await activities.planRemediationActivity({
    ...input,
    ...(triage.triageResult !== undefined ? { triageResult: triage.triageResult } : {}),
    ...(investigate.investigationResult !== undefined
      ? { investigationResult: investigate.investigationResult }
      : {}),
  });

  if (input.requireApproval === true) {
    const received = await condition(() => decision !== undefined, '1 hour');
    if (!received || decision === undefined) {
      return {
        incidentId: input.incidentId,
        executionId: input.executionId,
        organizationId: input.organizationId,
        status: 'expired',
        stages: {
          triage,
          investigate,
          planRemediation,
        },
      };
    }

    if (decision.decision !== 'approve') {
      return {
        incidentId: input.incidentId,
        executionId: input.executionId,
        organizationId: input.organizationId,
        status: decision.decision === 'expired' ? 'expired' : 'rejected',
        approvalDecision: decision,
        stages: {
          triage,
          investigate,
          planRemediation,
        },
      };
    }
  }

  const executeRemediation = await activities.executeRemediationActivity(input);
  const verifyRecovery = await activities.verifyRecoveryActivity(input);

  return {
    incidentId: input.incidentId,
    executionId: input.executionId,
    organizationId: input.organizationId,
    status: 'completed',
    ...(decision !== undefined ? { approvalDecision: decision } : {}),
    stages: {
      triage,
      investigate,
      planRemediation,
      executeRemediation,
      verifyRecovery,
    },
  };
}
