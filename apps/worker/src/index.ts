/**
 * @nexus/worker - Temporal Worker Package Exports
 * Phase 6 & Phase 18: Temporal Worker Initialization
 */

import type { ExecutionStatus } from '@nexus/shared';

export * from './constants';
export * from './activities/checkpoint-resume';
export * from './activities/execution-history';
export * from './activities/incident.activities';
export * from './worker';

export function initializeWorker(): ExecutionStatus {
  return 'pending';
}
