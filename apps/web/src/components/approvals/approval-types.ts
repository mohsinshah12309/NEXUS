/**
 * @nexus/web - Approval UI Domain View Models & Helpers
 * Phase 26: Approval Request API & UI
 */

import type { ApprovalStatus, ToolRiskLevel } from '@nexus/shared';

export interface ApprovalUiDecisionHistoryItem {
  readonly action: string;
  readonly actorUserId: string | null;
  readonly reason: string;
  readonly ipAddress: string | null;
  readonly createdAt: string;
}

export interface ApprovalUiItem {
  readonly id: string;
  readonly organizationId: string;
  readonly executionId: string;
  readonly action: string;
  readonly reason: string;
  readonly riskLevel: ToolRiskLevel;
  readonly proposedBy: string;
  readonly status: ApprovalStatus;
  readonly escalated: boolean;
  readonly expiresAt: string;
  readonly context: {
    readonly whatAction: string;
    readonly why: string;
    readonly system: string;
    readonly targetResource?: string | undefined;
    readonly evidence: readonly string[];
    readonly permissionsRequired: readonly string[];
  };
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly comment: string | null;
  readonly decisionHistory?: readonly ApprovalUiDecisionHistoryItem[] | undefined;
}

export interface ApprovalUiTemplate {
  readonly id: string;
  readonly name: string;
  readonly action: string;
  readonly description: string;
  readonly defaultRiskLevel: ToolRiskLevel;
  readonly requiredPermissions: readonly string[];
}

export interface ApprovalUiAnalytics {
  readonly totalCount: number;
  readonly statusCounts: {
    readonly pending: number;
    readonly approved: number;
    readonly rejected: number;
    readonly expired: number;
    readonly revoked: number;
  };
  readonly approvalRate: number;
  readonly averageDecisionTimeMs: number;
}

export function canBulkSelectForLowRiskDecision(item: ApprovalUiItem): boolean {
  return item.status === 'pending' && item.riskLevel === 'low';
}

export function formatDecisionLatency(ms: number): string {
  if (ms < 1000) {
    return `${ms}ms`;
  }
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remSeconds = seconds % 60;
  return `${minutes}m ${remSeconds}s`;
}
