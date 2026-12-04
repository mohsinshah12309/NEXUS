/**
 * @nexus/api - Approvals Service
 * Phase 25: Human Approval Workflow (1-hour expiry, audit trail, Slack/Email stub notifier)
 */

import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

import type {
  ApprovalRequestResponseDTO,
  CreateApprovalRequestDTO,
  DecideApprovalRequestDTO,
} from '@nexus/contracts';
import type { ApprovalContextPayload, AuthenticatedUser } from '@nexus/shared';

import { AuditService } from '../audit/audit.service';
import { TemporalService } from '../temporal/temporal.service';

import {
  ApprovalNotifier,
  type ApprovalRecord,
  ApprovalsStore,
  DEFAULT_APPROVAL_TTL_SECONDS,
} from './approvals.store';

export function toApprovalResponse(record: ApprovalRecord): ApprovalRequestResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    executionId: record.executionId,
    incidentId: record.incidentId,
    action: record.action,
    reason: record.reason,
    riskLevel: record.riskLevel,
    proposedBy: record.proposedBy,
    status: record.status,
    context: {
      ...record.context,
      evidence: [...record.context.evidence],
      permissionsRequired: [...record.context.permissionsRequired],
    },
    expiresAt: record.expiresAt.toISOString(),
    escalated: record.escalatedAt !== null,
    escalatedAt: record.escalatedAt !== null ? record.escalatedAt.toISOString() : null,
    escalatedTo: record.escalatedTo,
    decidedBy: record.decidedBy,
    decidedAt: record.decidedAt !== null ? record.decidedAt.toISOString() : null,
    comment: record.decisionComment,
    revokedBy: record.revokedBy,
    revokedAt: record.revokedAt !== null ? record.revokedAt.toISOString() : null,
    revokeReason: record.revokeReason,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function buildDefaultContext(dto: CreateApprovalRequestDTO): ApprovalContextPayload {
  if (dto.context !== undefined) {
    return dto.context;
  }
  return {
    whatAction: dto.action,
    why: dto.reason,
    system: 'nexus-runtime',
    evidence: [],
    permissionsRequired: ['executions:approve'],
  };
}

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    private readonly approvalsStore: ApprovalsStore,
    private readonly auditService: AuditService,
    private readonly notifier: ApprovalNotifier,
    @Optional() private readonly temporalService?: TemporalService
  ) {}

  async createApproval(input: {
    readonly organizationId: string;
    readonly dto: CreateApprovalRequestDTO;
    readonly now?: Date | undefined;
  }): Promise<ApprovalRequestResponseDTO> {
    const now = input.now ?? new Date();
    const ttlSeconds = input.dto.ttlSeconds ?? DEFAULT_APPROVAL_TTL_SECONDS;
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const context = buildDefaultContext(input.dto);

    const record = await this.approvalsStore.createApprovalScoped({
      organizationId: input.organizationId,
      executionId: input.dto.executionId,
      incidentId: input.dto.incidentId ?? null,
      action: input.dto.action,
      reason: input.dto.reason,
      riskLevel: input.dto.riskLevel,
      proposedBy: input.dto.proposedBy,
      context,
      expiresAt,
    });

    await this.notifier.notify({
      event: 'approval_requested',
      organizationId: record.organizationId,
      approvalId: record.id,
      executionId: record.executionId,
      action: record.action,
      riskLevel: record.riskLevel,
      proposedBy: record.proposedBy,
      recipientRole: 'approver',
      channels: ['slack', 'email'],
      context: record.context,
      dispatchedAt: now.toISOString(),
    });

    await this.auditService.recordSecurityEvent({
      organizationId: record.organizationId,
      actorUserId: null,
      actorEmail: `agent:${record.proposedBy}`,
      action: 'APPROVAL_REQUESTED',
      resource: `/api/v1/approvals/${record.id}`,
      requiredPermission: 'executions:approve',
      outcome: 'allowed',
      reason: `Approval requested for "${record.action}" (risk=${record.riskLevel}, expiresAt=${record.expiresAt.toISOString()})`,
    });

    return toApprovalResponse(record);
  }

  async expireAndSweepPending(
    organizationId: string,
    now: Date = new Date()
  ): Promise<readonly ApprovalRecord[]> {
    const expired = await this.approvalsStore.expireOverduePendingScoped(organizationId, now);
    for (const item of expired) {
      await this.auditService.recordSecurityEvent({
        organizationId: item.organizationId,
        actorUserId: null,
        actorEmail: 'system:approval-expiry',
        action: 'APPROVAL_EXPIRED_AUTO_REJECTED',
        resource: `/api/v1/approvals/${item.id}`,
        requiredPermission: 'executions:approve',
        outcome: 'denied',
        reason: `Approval expired after TTL (${item.expiresAt.toISOString()}) and was auto-rejected`,
      });
    }
    return expired;
  }

  async listPendingApprovals(
    organizationId: string,
    now: Date = new Date()
  ): Promise<readonly ApprovalRequestResponseDTO[]> {
    await this.expireAndSweepPending(organizationId, now);
    const pending = await this.approvalsStore.listPendingApprovalsScoped(organizationId);
    return pending.map(toApprovalResponse);
  }

  async decideApproval(input: {
    readonly user: AuthenticatedUser;
    readonly approvalId: string;
    readonly dto: DecideApprovalRequestDTO;
    readonly ipAddress?: string | undefined;
    readonly now?: Date | undefined;
  }): Promise<ApprovalRequestResponseDTO> {
    const now = input.now ?? new Date();
    const existing = await this.approvalsStore.findApprovalByIdScoped(
      input.user.organizationId,
      input.approvalId
    );
    if (existing === undefined) {
      throw new NotFoundException(`Approval request "${input.approvalId}" not found`);
    }

    if (existing.status !== 'pending') {
      throw new ConflictException(
        `Approval request "${existing.id}" is already in terminal status "${existing.status}"`
      );
    }

    if (existing.expiresAt.getTime() <= now.getTime()) {
      await this.approvalsStore.markApprovalExpiredScoped(
        input.user.organizationId,
        existing.id,
        now
      );
      await this.auditService.recordSecurityEvent({
        organizationId: input.user.organizationId,
        actorUserId: input.user.userId,
        actorEmail: input.user.email,
        action: 'APPROVAL_EXPIRED_AUTO_REJECTED',
        resource: `/api/v1/approvals/${existing.id}`,
        requiredPermission: 'executions:approve',
        outcome: 'denied',
        reason: `Approval expired at ${existing.expiresAt.toISOString()} and was auto-rejected`,
        ipAddress: input.ipAddress ?? null,
      });
      throw new ConflictException(
        `Approval request "${existing.id}" expired at ${existing.expiresAt.toISOString()} and was auto-rejected`
      );
    }

    const targetStatus = input.dto.decision === 'approve' ? 'approved' : 'rejected';
    const updated = await this.approvalsStore.decidePendingApprovalScoped({
      organizationId: input.user.organizationId,
      approvalId: existing.id,
      targetStatus,
      decidedBy: input.user.userId,
      decidedAt: now,
      comment: input.dto.comment ?? null,
      decisionIp: input.ipAddress ?? null,
    });

    if (updated === undefined) {
      throw new ConflictException(
        `Approval request "${existing.id}" could not be transitioned because its state changed concurrently`
      );
    }

    await this.auditService.recordSecurityEvent({
      organizationId: input.user.organizationId,
      actorUserId: input.user.userId,
      actorEmail: input.user.email,
      action: targetStatus === 'approved' ? 'APPROVAL_APPROVED' : 'APPROVAL_REJECTED',
      resource: `/api/v1/approvals/${updated.id}`,
      requiredPermission: 'executions:approve',
      outcome: targetStatus === 'approved' ? 'allowed' : 'denied',
      reason:
        input.dto.comment !== undefined && input.dto.comment.length > 0
          ? `Approval ${targetStatus} by ${input.user.email}: ${input.dto.comment}`
          : `Approval ${targetStatus} by ${input.user.email}`,
      ipAddress: input.ipAddress ?? null,
    });

    if (updated.context.temporalWorkflowId !== undefined && this.temporalService !== undefined) {
      try {
        await this.temporalService.signalApprovalDecision(updated.context.temporalWorkflowId, {
          approvalId: updated.id,
          decision: input.dto.decision,
          decidedBy: input.user.userId,
          comment: input.dto.comment,
        });
      } catch (error: unknown) {
        if (error instanceof ServiceUnavailableException) {
          this.logger.warn(
            `Approval ${updated.id} decided (${updated.status}) but Temporal workflow signal could not be delivered: ${error.message}`
          );
        } else {
          throw error;
        }
      }
    }

    return toApprovalResponse(updated);
  }
}
