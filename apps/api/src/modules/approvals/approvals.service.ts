/**
 * @nexus/api - Approvals Service
 * Phase 25 & Phase 26: Human Approval Workflow, Escalation, Bulk Low-Risk Actions, Templates & Analytics
 */

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

import type {
  ApprovalAnalyticsResponseDTO,
  ApprovalDecisionHistoryItemDTO,
  ApprovalRequestResponseDTO,
  ApprovalTemplateResponseDTO,
  BulkApprovalDecisionRequestDTO,
  BulkApprovalDecisionResponseDTO,
  CreateApprovalRequestDTO,
  DecideApprovalRequestDTO,
} from '@nexus/contracts';
import type { ApprovalContextPayload, AuthenticatedUser } from '@nexus/shared';

import { AuditService } from '../audit/audit.service';
import { TemporalService } from '../temporal/temporal.service';

import {
  APPROVAL_ESCALATION_THRESHOLD_MS,
  type ApprovalNotificationPayload,
  ApprovalNotifier,
  type ApprovalRecord,
  ApprovalsStore,
  DEFAULT_APPROVAL_TTL_SECONDS,
  StubApprovalNotifier,
  WebhookApprovalNotifier,
} from './approvals.store';

export const APPROVAL_TEMPLATES: readonly ApprovalTemplateResponseDTO[] = [
  {
    id: 'tpl-restart-service',
    name: 'Restart Service',
    action: 'restart-service',
    description: 'Perform a controlled rolling restart of a degraded service workload.',
    defaultRiskLevel: 'high',
    requiredPermissions: ['executions:approve', 'executions:write'],
    defaultReason: 'Recover unresponsive service workers or exhausted local connection pools.',
    suggestedSystem: 'kubernetes-workload',
  },
  {
    id: 'tpl-rollback-deployment',
    name: 'Rollback Deployment',
    action: 'rollback-deployment',
    description: 'Roll back a service deployment to the previous verified healthy revision.',
    defaultRiskLevel: 'high',
    requiredPermissions: ['executions:approve', 'workflows:write'],
    defaultReason: 'Mitigate error rate or latency regression introduced by the latest rollout.',
    suggestedSystem: 'deployment-pipeline',
  },
  {
    id: 'tpl-scale-resource',
    name: 'Scale Resource Replicas',
    action: 'scale-resource',
    description: 'Adjust replica count horizontally to absorb elevated request volume.',
    defaultRiskLevel: 'low',
    requiredPermissions: ['executions:approve'],
    defaultReason: 'Add temporary compute headroom while root cause mitigation completes.',
    suggestedSystem: 'autoscaler',
  },
];

export function toApprovalResponse(
  record: ApprovalRecord,
  decisionHistory?: readonly ApprovalDecisionHistoryItemDTO[]
): ApprovalRequestResponseDTO {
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
    ...(decisionHistory !== undefined ? { decisionHistory: [...decisionHistory] } : {}),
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
  private readonly fallbackWebhookNotifier = new WebhookApprovalNotifier();

  constructor(
    private readonly approvalsStore: ApprovalsStore,
    private readonly auditService: AuditService,
    private readonly notifier: ApprovalNotifier,
    @Optional() private readonly temporalService?: TemporalService
  ) {}

  private async dispatchApprovalNotification(payload: ApprovalNotificationPayload): Promise<void> {
    await this.notifier.notify(payload);
    if (
      this.notifier instanceof StubApprovalNotifier &&
      (process.env['APPROVAL_WEBHOOK_URL']?.trim().length ?? 0) > 0
    ) {
      await this.fallbackWebhookNotifier.notify(payload);
    }
  }

  async createApproval(input: {
    readonly organizationId: string;
    readonly dto: CreateApprovalRequestDTO;
    readonly now?: Date | undefined;
  }): Promise<ApprovalRequestResponseDTO> {
    const now = input.now ?? new Date();
    const ttlSeconds = input.dto.ttlSeconds ?? DEFAULT_APPROVAL_TTL_SECONDS;
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const context = buildDefaultContext(input.dto);
    if (
      context.temporalWorkflowId !== undefined &&
      (context.remediationPlanId === undefined || context.remediationPlanVersion === undefined)
    ) {
      throw new BadRequestException(
        'Workflow approvals require remediationPlanId and remediationPlanVersion'
      );
    }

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

    await this.dispatchApprovalNotification({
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

  async escalateOverdueApprovals(
    organizationId: string,
    now: Date = new Date()
  ): Promise<readonly ApprovalRequestResponseDTO[]> {
    await this.expireAndSweepPending(organizationId, now);
    const cutoff = new Date(now.getTime() - APPROVAL_ESCALATION_THRESHOLD_MS);
    const escalated = await this.approvalsStore.escalateOverduePendingScoped(
      organizationId,
      cutoff,
      now,
      'org-admin'
    );

    for (const item of escalated) {
      await this.dispatchApprovalNotification({
        event: 'approval_escalated',
        organizationId: item.organizationId,
        approvalId: item.id,
        executionId: item.executionId,
        action: item.action,
        riskLevel: item.riskLevel,
        proposedBy: item.proposedBy,
        recipientRole: 'admin',
        channels: ['slack', 'email'],
        context: item.context,
        dispatchedAt: now.toISOString(),
      });

      await this.auditService.recordSecurityEvent({
        organizationId: item.organizationId,
        actorUserId: null,
        actorEmail: 'system:approval-escalation',
        action: 'APPROVAL_ESCALATED',
        resource: `/api/v1/approvals/${item.id}`,
        requiredPermission: 'executions:approve',
        outcome: 'allowed',
        reason: 'Pending approval exceeded 30-minute SLA and was escalated to org-admin',
      });
    }

    return escalated.map((item) => toApprovalResponse(item));
  }

  async listPendingApprovals(
    organizationId: string,
    now: Date = new Date()
  ): Promise<readonly ApprovalRequestResponseDTO[]> {
    await this.escalateOverdueApprovals(organizationId, now);
    const pending = await this.approvalsStore.listPendingApprovalsScoped(organizationId);
    return pending.map((item) => toApprovalResponse(item));
  }

  async getApprovalDetails(
    organizationId: string,
    approvalId: string,
    now: Date = new Date()
  ): Promise<ApprovalRequestResponseDTO> {
    await this.expireAndSweepPending(organizationId, now);
    const record = await this.approvalsStore.findApprovalByIdScoped(organizationId, approvalId);
    if (record === undefined) {
      throw new NotFoundException(`Approval request "${approvalId}" not found`);
    }

    const auditEvents = await this.auditService.listAuditLogs(
      organizationId,
      50,
      `/api/v1/approvals/${record.id}`
    );
    const history: ApprovalDecisionHistoryItemDTO[] = auditEvents.map((event) => ({
      action: event.action,
      actorUserId: event.actorUserId,
      reason: event.reason,
      ipAddress: event.ipAddress,
      createdAt: event.createdAt,
    }));

    return toApprovalResponse(record, history);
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

    // Dashboard workers consume the tenant-scoped durable decision after reconnects.
    if (
      updated.context.temporalWorkflowId !== undefined &&
      !updated.context.temporalWorkflowId.startsWith('dashboard-') &&
      this.temporalService !== undefined
    ) {
      try {
        await this.temporalService.signalApprovalDecision(updated.context.temporalWorkflowId, {
          organizationId: updated.organizationId,
          executionId: updated.executionId,
          planId: updated.context.remediationPlanId,
          planVersion: updated.context.remediationPlanVersion,
          decidedAt: now.toISOString(),
          expiresAt: updated.expiresAt.toISOString(),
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

  async revokeApproval(input: {
    readonly user: AuthenticatedUser;
    readonly approvalId: string;
    readonly reason?: string | undefined;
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
        `Cannot revoke approval "${existing.id}" in terminal status "${existing.status}"`
      );
    }

    const updated = await this.approvalsStore.revokePendingApprovalScoped({
      organizationId: input.user.organizationId,
      approvalId: existing.id,
      revokedBy: input.user.userId,
      revokedAt: now,
      reason: input.reason ?? null,
    });
    if (updated === undefined) {
      throw new ConflictException(`Approval "${existing.id}" could not be revoked concurrently`);
    }

    await this.auditService.recordSecurityEvent({
      organizationId: input.user.organizationId,
      actorUserId: input.user.userId,
      actorEmail: input.user.email,
      action: 'APPROVAL_REVOKED',
      resource: `/api/v1/approvals/${updated.id}`,
      requiredPermission: 'executions:write',
      outcome: 'denied',
      reason:
        input.reason !== undefined && input.reason.length > 0
          ? `Approval revoked by ${input.user.email}: ${input.reason}`
          : `Approval revoked by ${input.user.email}`,
      ipAddress: input.ipAddress ?? null,
    });

    return toApprovalResponse(updated);
  }

  async bulkDecideApprovals(input: {
    readonly user: AuthenticatedUser;
    readonly dto: BulkApprovalDecisionRequestDTO;
    readonly ipAddress?: string | undefined;
    readonly now?: Date | undefined;
  }): Promise<BulkApprovalDecisionResponseDTO> {
    const now = input.now ?? new Date();
    const uniqueIds = Array.from(new Set(input.dto.approvalIds));
    const records: ApprovalRecord[] = [];

    for (const id of uniqueIds) {
      const record = await this.approvalsStore.findApprovalByIdScoped(
        input.user.organizationId,
        id
      );
      if (record === undefined) {
        throw new NotFoundException(`Approval request "${id}" not found`);
      }
      if (record.riskLevel !== 'low') {
        throw new BadRequestException(
          `Bulk approval decisions are permitted only for low-risk actions ("${record.id}" has riskLevel="${record.riskLevel}")`
        );
      }
      if (record.status !== 'pending') {
        throw new ConflictException(
          `Approval "${record.id}" is already in status "${record.status}"`
        );
      }
      if (record.expiresAt.getTime() <= now.getTime()) {
        throw new ConflictException(`Approval "${record.id}" has expired`);
      }
      records.push(record);
    }

    const updatedItems: ApprovalRequestResponseDTO[] = [];
    for (const record of records) {
      const decided = await this.decideApproval({
        user: input.user,
        approvalId: record.id,
        dto: {
          decision: input.dto.decision,
          comment: input.dto.comment ?? `Bulk ${input.dto.decision} (low-risk batch)`,
        },
        ipAddress: input.ipAddress,
        now,
      });
      updatedItems.push(decided);
    }

    return {
      organizationId: input.user.organizationId,
      decision: input.dto.decision,
      updatedCount: updatedItems.length,
      approvalIds: updatedItems.map((item) => item.id),
      items: updatedItems,
    };
  }

  getApprovalTemplates(): readonly ApprovalTemplateResponseDTO[] {
    return APPROVAL_TEMPLATES;
  }

  async getApprovalAnalytics(
    organizationId: string,
    now: Date = new Date()
  ): Promise<ApprovalAnalyticsResponseDTO> {
    await this.expireAndSweepPending(organizationId, now);
    const all = await this.approvalsStore.listAllApprovalsScoped(organizationId);

    const statusCounts = {
      pending: 0,
      approved: 0,
      rejected: 0,
      expired: 0,
      revoked: 0,
    };

    let decisionDurationSumMs = 0;
    let decidedDurationCount = 0;
    const workloadMap = new Map<string, number>();

    for (const item of all) {
      statusCounts[item.status] += 1;
      if (item.decidedAt !== null) {
        decisionDurationSumMs += Math.max(0, item.decidedAt.getTime() - item.createdAt.getTime());
        decidedDurationCount += 1;
      }
      if (item.decidedBy !== null) {
        workloadMap.set(item.decidedBy, (workloadMap.get(item.decidedBy) ?? 0) + 1);
      }
    }

    const totalDecided = statusCounts.approved + statusCounts.rejected;
    const approvalRate =
      totalDecided > 0 ? Number((statusCounts.approved / totalDecided).toFixed(4)) : 0;
    const averageDecisionTimeMs =
      decidedDurationCount > 0 ? Math.round(decisionDurationSumMs / decidedDurationCount) : 0;

    const approverWorkload = Array.from(workloadMap.entries())
      .map(([userId, decisionsCount]) => ({ userId, decisionsCount }))
      .sort((a, b) => b.decisionsCount - a.decisionsCount);

    return {
      organizationId,
      totalCount: all.length,
      statusCounts,
      approvalRate,
      averageDecisionTimeMs,
      approverWorkload,
    };
  }
}
