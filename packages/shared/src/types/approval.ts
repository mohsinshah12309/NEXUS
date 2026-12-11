/**
 * @nexus/shared - Human-in-the-Loop Approval Domain Types
 * Phase 6, Phase 25 & Phase 26: Approval Lifecycle & Audit Context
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

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'revoked'] as const;

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export interface ApprovalContextPayload {
  readonly whatAction: string;
  readonly why: string;
  readonly system: string;
  readonly targetResource?: string | undefined;
  readonly evidence: readonly string[];
  readonly permissionsRequired: readonly string[];
  readonly templateId?: string | undefined;
  readonly remediationPlanId?: string | undefined;
  readonly remediationPlanVersion?: string | undefined;
  readonly temporalWorkflowId?: string | undefined;
}

export interface ApprovalRequest {
  readonly id: ApprovalRequestId | string;
  readonly organizationId?: OrganizationId | undefined;
  readonly executionId: ExecutionId;
  readonly action: string;
  readonly reason: string;
  readonly riskLevel: ToolRiskLevel;
  readonly status: ApprovalStatus;
  readonly proposedBy: AgentId;
  readonly context?: ApprovalContextPayload | undefined;
  readonly expiresAt?: Date | undefined;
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
  | { readonly status: 'expired'; readonly expiredAt: Date }
  | {
      readonly status: 'revoked';
      readonly revokedBy: UserId;
      readonly revokedAt: Date;
      readonly comment?: string | undefined;
    };

const VALID_APPROVAL_TRANSITIONS: Readonly<Record<ApprovalStatus, readonly ApprovalStatus[]>> = {
  pending: ['approved', 'rejected', 'expired', 'revoked'],
  approved: [],
  rejected: [],
  expired: [],
  revoked: [],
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

  if (target === 'revoked') {
    if (context.decidedBy === undefined) {
      return {
        ok: false,
        reason: 'Transitioning an approval to "revoked" requires decidedBy UserId.',
      };
    }
    return {
      ok: true,
      state: {
        status: 'revoked',
        revokedBy: context.decidedBy,
        revokedAt: context.timestamp,
        comment: context.comment,
      },
    };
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
