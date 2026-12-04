/**
 * @nexus/worker - Deterministic IncidentInvestigationWorkflow
 * Phase 18: Temporal Workflow Orchestration
 */

import { proxyActivities } from '@temporalio/workflow';

import type { ActivityStageResult, IncidentWorkflowInput } from '../activities/incident.activities';

export type { ActivityStageResult, IncidentWorkflowInput };

export interface IncidentWorkflowResult {
  readonly incidentId: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly status: 'completed';
  readonly stages: {
    readonly triage: ActivityStageResult;
    readonly investigate: ActivityStageResult;
    readonly planRemediation: ActivityStageResult;
    readonly executeRemediation: ActivityStageResult;
    readonly verifyRecovery: ActivityStageResult;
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
  input: IncidentWorkflowInput
): Promise<IncidentWorkflowResult> {
  const triage = await activities.triageActivity(input);
  const investigate = await activities.investigateActivity(input);
  const planRemediation = await activities.planRemediationActivity(input);
  const executeRemediation = await activities.executeRemediationActivity(input);
  const verifyRecovery = await activities.verifyRecoveryActivity(input);

  return {
    incidentId: input.incidentId,
    executionId: input.executionId,
    organizationId: input.organizationId,
    status: 'completed',
    stages: {
      triage,
      investigate,
      planRemediation,
      executeRemediation,
      verifyRecovery,
    },
  };
}
