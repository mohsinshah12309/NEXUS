/**
 * @nexus/web - Dead Letter Queue UI Types
 * Phase 35: Dead Letter Queue for Failed Executions
 */

export type DlqUiResolutionStatus = 'pending' | 'retried' | 'aborted' | 'escalated' | 'resolved';

export interface DlqUiEntry {
  readonly id: string;
  readonly organizationId: string;
  readonly executionId: string;
  readonly agentId: string | null;
  readonly toolId: string | null;
  readonly errorType: string;
  readonly failureReason: string;
  readonly failedAt: string;
  readonly retryCount: number;
  readonly maxRetries: number;
  readonly resolutionStatus: DlqUiResolutionStatus;
  readonly escalatedTo: string | null;
  readonly resolutionNotes: string | null;
}

export interface DlqUiBreakdownItem {
  readonly key: string;
  readonly count: number;
  readonly failureShare: number;
}

export interface DlqUiMetrics {
  readonly organizationId: string;
  readonly totalEntries: number;
  readonly pendingCount: number;
  readonly alertThreshold: number;
  readonly alertTriggered: boolean;
  readonly byAgent: readonly DlqUiBreakdownItem[];
  readonly byTool: readonly DlqUiBreakdownItem[];
  readonly byErrorType: readonly DlqUiBreakdownItem[];
}
