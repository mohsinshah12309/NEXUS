/**
 * @nexus/api - Approvals Persistence & Notification Abstractions
 * Phase 25 & Phase 26: Human Approval Workflow
 */

import type { ApprovalContextPayload, ApprovalStatus, ToolRiskLevel } from '@nexus/shared';

export const DEFAULT_APPROVAL_TTL_SECONDS = 3600;
export const APPROVAL_ESCALATION_THRESHOLD_MS = 30 * 60 * 1000;

export interface ApprovalRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly executionId: string;
  readonly incidentId: string | null;
  readonly action: string;
  readonly reason: string;
  readonly riskLevel: ToolRiskLevel;
  readonly proposedBy: string;
  readonly status: ApprovalStatus;
  readonly context: ApprovalContextPayload;
  readonly expiresAt: Date;
  readonly escalatedAt: Date | null;
  readonly escalatedTo: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: Date | null;
  readonly decisionComment: string | null;
  readonly decisionIp: string | null;
  readonly revokedBy: string | null;
  readonly revokedAt: Date | null;
  readonly revokeReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CreateApprovalRecordInput {
  readonly organizationId: string;
  readonly executionId: string;
  readonly incidentId: string | null;
  readonly action: string;
  readonly reason: string;
  readonly riskLevel: ToolRiskLevel;
  readonly proposedBy: string;
  readonly context: ApprovalContextPayload;
  readonly expiresAt: Date;
}

export interface DecideApprovalRecordInput {
  readonly organizationId: string;
  readonly approvalId: string;
  readonly targetStatus: 'approved' | 'rejected';
  readonly decidedBy: string;
  readonly decidedAt: Date;
  readonly comment: string | null;
  readonly decisionIp: string | null;
}

export interface RevokeApprovalRecordInput {
  readonly organizationId: string;
  readonly approvalId: string;
  readonly revokedBy: string;
  readonly revokedAt: Date;
  readonly reason: string | null;
}

export interface ApprovalNotificationPayload {
  readonly event: 'approval_requested' | 'approval_escalated';
  readonly organizationId: string;
  readonly approvalId: string;
  readonly executionId: string;
  readonly action: string;
  readonly riskLevel: ToolRiskLevel;
  readonly proposedBy: string;
  readonly recipientRole: 'approver' | 'admin';
  readonly channels: readonly ('slack' | 'email')[];
  readonly context: ApprovalContextPayload;
  readonly dispatchedAt: string;
}

export abstract class ApprovalNotifier {
  abstract notify(payload: ApprovalNotificationPayload): Promise<void>;
}

/**
 * Deterministic notification adapter (Slack/Email stub) capturing outbound webhook/email
 * payloads for inspection without inventing external Slack/SMTP credentials.
 */
export class StubApprovalNotifier extends ApprovalNotifier {
  private readonly delivered: ApprovalNotificationPayload[] = [];

  async notify(payload: ApprovalNotificationPayload): Promise<void> {
    this.delivered.push(payload);
  }

  getDeliveredNotifications(): readonly ApprovalNotificationPayload[] {
    return [...this.delivered];
  }
}

export abstract class ApprovalsStore {
  abstract createApprovalScoped(input: CreateApprovalRecordInput): Promise<ApprovalRecord>;

  abstract expireOverduePendingScoped(
    organizationId: string,
    now: Date
  ): Promise<readonly ApprovalRecord[]>;

  abstract listPendingApprovalsScoped(organizationId: string): Promise<readonly ApprovalRecord[]>;

  abstract listAllApprovalsScoped(organizationId: string): Promise<readonly ApprovalRecord[]>;

  abstract findApprovalByIdScoped(
    organizationId: string,
    approvalId: string
  ): Promise<ApprovalRecord | undefined>;

  abstract decidePendingApprovalScoped(
    input: DecideApprovalRecordInput
  ): Promise<ApprovalRecord | undefined>;

  abstract markApprovalExpiredScoped(
    organizationId: string,
    approvalId: string,
    now: Date
  ): Promise<ApprovalRecord | undefined>;

  abstract escalateOverduePendingScoped(
    organizationId: string,
    olderThan: Date,
    escalatedAt: Date,
    escalatedTo: string
  ): Promise<readonly ApprovalRecord[]>;

  abstract revokePendingApprovalScoped(
    input: RevokeApprovalRecordInput
  ): Promise<ApprovalRecord | undefined>;
}
