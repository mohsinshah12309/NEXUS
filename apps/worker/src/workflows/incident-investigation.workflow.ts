/**
 * @nexus/worker - Deterministic IncidentInvestigationWorkflow
 * Phase 18: Temporal Workflow Orchestration
 */

import {
  condition,
  defineSignal,
  defineQuery,
  patched,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';

import type { ActivityStageResult, IncidentWorkflowInput } from '../activities/incident.activities';
import { INCIDENT_ACTIVITY_RETRY_POLICY, INCIDENT_ACTIVITY_TIMEOUTS } from '../activity-policy';

import { type ApprovalBinding, isApprovalForPlan } from './approval-correlation';

export type { ActivityStageResult, IncidentWorkflowInput };

export interface ApprovalSignalPayload {
  readonly organizationId?: string | undefined;
  readonly executionId?: string | undefined;
  readonly planId?: string | undefined;
  readonly planVersion?: string | undefined;
  readonly decidedAt?: string | undefined;
  readonly expiresAt?: string | undefined;
  readonly approvalId: string;
  readonly decision: 'approve' | 'reject' | 'expired';
  readonly decidedBy: string;
  readonly comment?: string | undefined;
}

export interface CheckpointResumeSignalPayload {
  readonly executionId: string;
  readonly resumedFrom: string | null;
  readonly resumeCount: number;
  readonly reason: string;
  readonly workerId?: string | undefined;
  readonly pendingStepsRemaining: readonly string[];
}

export const approvalContextQuery = defineQuery<ApprovalBinding | undefined>('approvalContext');
export const approvalDecisionSignal = defineSignal<[ApprovalSignalPayload]>('approvalDecision');
export const checkpointResumeSignal =
  defineSignal<[CheckpointResumeSignalPayload]>('checkpointResume');

export interface IncidentWorkflowResult {
  readonly incidentId: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly status:
    | 'needs_human_triage'
    | 'completed'
    | 'rejected'
    | 'expired'
    | 'blocked'
    | 'compensated'
    | 'failed'
    | 'recovery_unverified';
  readonly approvalDecision?: ApprovalSignalPayload | undefined;
  readonly lastResumeSignal?: CheckpointResumeSignalPayload | undefined;
  readonly stages: {
    readonly triage: ActivityStageResult;
    readonly investigate?: ActivityStageResult | undefined;
    readonly planRemediation?: ActivityStageResult | undefined;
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
  ...INCIDENT_ACTIVITY_TIMEOUTS,
  retry: INCIDENT_ACTIVITY_RETRY_POLICY,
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
  const scopedApprovals = patched('incident-correlated-approvals-v1');
  let approvalBinding: ApprovalBinding | undefined;
  setHandler(approvalContextQuery, () => approvalBinding);
  let decision: ApprovalSignalPayload | undefined;
  let lastResumeSignal: CheckpointResumeSignalPayload | undefined;
  setHandler(approvalDecisionSignal, (payload) => {
    if (
      !scopedApprovals ||
      (decision === undefined &&
        approvalBinding !== undefined &&
        isApprovalForPlan(payload, approvalBinding, Date.now()))
    ) {
      decision = payload;
    }
  });
  setHandler(checkpointResumeSignal, (payload) => {
    if (payload.executionId === input.executionId) lastResumeSignal = payload;
  });

  // New histories honor triage before diagnostics; preserve old command order during replay.
  const scopedHandoffs = patched('incident-scoped-handoffs-v1');
  let triage: ActivityStageResult;
  let investigate: ActivityStageResult;
  if (scopedHandoffs || input.parallelCollaboration === false) {
    triage = await activities.triageActivity(input);
    if (scopedHandoffs && triage.triageResult?.routingDecision === 'human_triage') {
      return {
        incidentId: input.incidentId,
        executionId: input.executionId,
        organizationId: input.organizationId,
        status: 'needs_human_triage',
        stages: { triage },
      };
    }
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

  if (scopedApprovals && planRemediation.remediationPlan !== undefined) {
    approvalBinding = {
      organizationId: input.organizationId,
      executionId: input.executionId,
      planId: planRemediation.remediationPlan.id,
      planVersion: planRemediation.remediationPlan.createdAt,
    };
  }
  if (
    input.requireApproval === true ||
    (scopedApprovals && planRemediation.remediationPlan?.requiresHumanApproval === true)
  ) {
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

  const executionInput: IncidentWorkflowInput = {
    ...input,
    ...(scopedApprovals ? { approvalStatus: undefined } : {}),
    ...(decision?.decision === 'approve'
      ? {
          approvalStatus: 'approved' as const,
          approvalId: decision.approvalId,
          approvalExpiresAt: decision.expiresAt,
        }
      : {}),
    ...(planRemediation.remediationPlan !== undefined
      ? { remediationPlan: planRemediation.remediationPlan }
      : {}),
  };
  const executeRemediation = await activities.executeRemediationActivity(executionInput);
  const executionStatus = executeRemediation.executionResult?.status;
  if (patched('incident-outcome-integrity-v1') && executionStatus !== 'completed') {
    return {
      incidentId: input.incidentId,
      executionId: input.executionId,
      organizationId: input.organizationId,
      status:
        executionStatus === 'blocked'
          ? 'blocked'
          : executionStatus === 'compensation_required'
            ? executeRemediation.compensationReport?.status === 'compensated'
              ? 'compensated'
              : 'failed'
            : 'recovery_unverified',
      ...(decision !== undefined ? { approvalDecision: decision } : {}),
      ...(lastResumeSignal !== undefined ? { lastResumeSignal } : {}),
      stages: { triage, investigate, planRemediation, executeRemediation },
    };
  }
  const verifyRecovery = await activities.verifyRecoveryActivity(executionInput);

  return {
    incidentId: input.incidentId,
    executionId: input.executionId,
    organizationId: input.organizationId,
    status:
      executionStatus === 'completed' && verifyRecovery.recoveryEvidence?.status === 'healthy'
        ? 'completed'
        : verifyRecovery.recoveryEvidence?.status === 'unhealthy'
          ? 'failed'
          : 'recovery_unverified',
    ...(decision !== undefined ? { approvalDecision: decision } : {}),
    ...(lastResumeSignal !== undefined ? { lastResumeSignal } : {}),
    stages: {
      triage,
      investigate,
      planRemediation,
      executeRemediation,
      verifyRecovery,
    },
  };
}
