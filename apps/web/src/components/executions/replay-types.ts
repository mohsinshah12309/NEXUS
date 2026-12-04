/**
 * @nexus/web - Workflow Replay UI Domain Types
 * Phase 33: Workflow Replay & Time-Travel Debugging
 */

export interface ReplayUiStep {
  readonly stepIndex: number;
  readonly stepId: string;
  readonly stepName: string;
  readonly agentId: string;
  readonly toolId: string | null;
  readonly status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  readonly durationMs: number;
  readonly retryCount: number;
  readonly input: unknown;
  readonly output: unknown;
  readonly error: string | null;
  readonly stateBefore: Readonly<Record<string, unknown>>;
  readonly stateAfter: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface ReplayUiTimeline {
  readonly executionId: string;
  readonly organizationId: string;
  readonly workflowVersionId: string;
  readonly status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  readonly deterministic: true;
  readonly modifiesProductionData: false;
  readonly initialState: Readonly<Record<string, unknown>>;
  readonly finalState: Readonly<Record<string, unknown>>;
  readonly failedStepIndex: number | null;
  readonly totalSteps: number;
  readonly timeline: readonly ReplayUiStep[];
}

export function formatStepDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }
  return `${(durationMs / 1000).toFixed(2)}s`;
}
