/**
 * @nexus/shared - Human-in-the-Loop Approval Domain Types
 * Phase 6: Shared TypeScript Types Package
 */

import type {
  AgentId,
  ApprovalRequestId,
  ExecutionId,
  OrganizationId,
  TransitionResult,
  UserId,
} from './common';
import type { ToolRiskLevel } from './tool';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface ApprovalRequest {
  readonly id: ApprovalRequestId | string;
  readonly organizationId?: OrganizationId | undefined;
  readonly executionId: ExecutionId;
  readonly action: string;
  readonly reason: string;
  readonly riskLevel: ToolRiskLevel;
  readonly status: ApprovalStatus;
  readonly proposedBy: AgentId;
  readonly decidedBy?: UserId;
  readonly decidedAt?: Date;
  readonly comment?: string;
}

export type ApprovalState =
  | { readonly status: 'pending'; readonly expiresAt: Date }
  | {
      readonly status: 'approved';
      readonly decidedBy: UserId;
      readonly decidedAt: Date;
      readonly comment?: string | undefined;
    }
  | {
      readonly status: 'rejected';
      readonly decidedBy: UserId;
      readonly decidedAt: Date;
      readonly comment?: string | undefined;
    }
  | { readonly status: 'expired'; readonly expiredAt: Date };

const VALID_APPROVAL_TRANSITIONS: Readonly<Record<ApprovalStatus, readonly ApprovalStatus[]>> = {
  pending: ['approved', 'rejected', 'expired'],
  approved: [],
  rejected: [],
  expired: [],
};

export function canTransitionApprovalStatus(from: ApprovalStatus, to: ApprovalStatus): boolean {
  return VALID_APPROVAL_TRANSITIONS[from].includes(to);
}

export function transitionApprovalStatus(
  current: ApprovalState,
  target: ApprovalStatus,
  context: {
    readonly timestamp: Date;
    readonly decidedBy?: UserId | undefined;
    readonly comment?: string | undefined;
  }
): TransitionResult<ApprovalState> {
  if (!canTransitionApprovalStatus(current.status, target)) {
    return {
      ok: false,
      reason: `Invalid approval status transition from "${current.status}" to "${target}".`,
    };
  }

  if (target === 'expired') {
    return { ok: true, state: { status: 'expired', expiredAt: context.timestamp } };
  }

  if (target === 'approved' || target === 'rejected') {
    if (context.decidedBy === undefined) {
      return {
        ok: false,
        reason: `Transitioning an approval to "${target}" requires decidedBy UserId.`,
      };
    }
    return {
      ok: true,
      state: {
        status: target,
        decidedBy: context.decidedBy,
        decidedAt: context.timestamp,
        comment: context.comment,
      },
    };
  }

  return { ok: false, reason: 'Cannot transition approval back to "pending".' };
}
