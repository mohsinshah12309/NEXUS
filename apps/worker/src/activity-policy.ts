// Workflow-safe policy: do not import Node APIs or activity implementations here.
export const INCIDENT_ACTIVITY_RETRY_POLICY = {
  maximumAttempts: 5,
  initialInterval: '1s',
  backoffCoefficient: 2,
} as const;

export const INCIDENT_ACTIVITY_TIMEOUTS = {
  startToCloseTimeout: '30s',
  scheduleToCloseTimeout: '5m',
  heartbeatTimeout: '60s',
} as const;
