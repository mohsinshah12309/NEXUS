// eslint-disable-next-line import/no-extraneous-dependencies -- Test workflow bundles the worker workspace's installed Temporal SDK.
import { proxyActivities } from '@temporalio/workflow';

import type {
  IncidentActivitiesRegistry,
  IncidentWorkflowInput,
} from '../../../apps/worker/src/activities/incident.activities';

const activities = proxyActivities<Pick<IncidentActivitiesRegistry, 'verifyRecoveryActivity'>>({
  startToCloseTimeout: '5 seconds',
  retry: { initialInterval: '100 milliseconds', maximumAttempts: 2 },
});
export async function traceRetryWorkflow(input: IncidentWorkflowInput): Promise<unknown> {
  return activities.verifyRecoveryActivity(input);
}
