import 'reflect-metadata';
import crypto from 'node:crypto';

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { asOrganizationId, asUserId, type AuthenticatedUser } from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';
import type { TemporalService } from '../temporal/temporal.service';

import { ApprovalsService } from './approvals.service';
import {
  type ApprovalRecord,
  ApprovalsStore,
  type CreateApprovalRecordInput,
  type DecideApprovalRecordInput,
  type RevokeApprovalRecordInput,
  StubApprovalNotifier,
} from './approvals.store';

export class InMemoryApprovalsStore extends ApprovalsStore {
  private readonly records = new Map<string, ApprovalRecord>();

  async createApprovalScoped(input: CreateApprovalRecordInput): Promise<ApprovalRecord> {
    const now = new Date();
    const record: ApprovalRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      executionId: input.executionId,
      incidentId: input.incidentId,
      action: input.action,
      reason: input.reason,
      riskLevel: input.riskLevel,
      proposedBy: input.proposedBy,
      status: 'pending',
      context: input.context,
      expiresAt: input.expiresAt,
      escalatedAt: null,
      escalatedTo: null,
      decidedBy: null,
      decidedAt: null,
      decisionComment: null,
      decisionIp: null,
      revokedBy: null,
      revokedAt: null,
      revokeReason: null,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(record.id, record);
    return record;
  }

  async expireOverduePendingScoped(
    organizationId: string,
    now: Date
  ): Promise<readonly ApprovalRecord[]> {
    const expired: ApprovalRecord[] = [];
    for (const [id, record] of this.records.entries()) {
      if (
        record.organizationId === organizationId &&
        record.status === 'pending' &&
        record.expiresAt.getTime() <= now.getTime()
      ) {
        const updated: ApprovalRecord = { ...record, status: 'expired', updatedAt: now };
        this.records.set(id, updated);
        expired.push(updated);
      }
    }
    return expired;
  }

  async listPendingApprovalsScoped(organizationId: string): Promise<readonly ApprovalRecord[]> {
    return Array.from(this.records.values()).filter(
      (item) => item.organizationId === organizationId && item.status === 'pending'
    );
  }

  async listAllApprovalsScoped(organizationId: string): Promise<readonly ApprovalRecord[]> {
    return Array.from(this.records.values()).filter(
      (item) => item.organizationId === organizationId
    );
  }

  async findApprovalByIdScoped(
    organizationId: string,
    approvalId: string
  ): Promise<ApprovalRecord | undefined> {
    const item = this.records.get(approvalId);
    return item !== undefined && item.organizationId === organizationId ? item : undefined;
  }

  async decidePendingApprovalScoped(
    input: DecideApprovalRecordInput
  ): Promise<ApprovalRecord | undefined> {
    const existing = this.records.get(input.approvalId);
    if (
      existing === undefined ||
      existing.organizationId !== input.organizationId ||
      existing.status !== 'pending'
    ) {
      return undefined;
    }
    const updated: ApprovalRecord = {
      ...existing,
      status: input.targetStatus,
      decidedBy: input.decidedBy,
      decidedAt: input.decidedAt,
      decisionComment: input.comment,
      decisionIp: input.decisionIp,
      updatedAt: input.decidedAt,
    };
    this.records.set(existing.id, updated);
    return updated;
  }

  async markApprovalExpiredScoped(
    organizationId: string,
    approvalId: string,
    now: Date
  ): Promise<ApprovalRecord | undefined> {
    const existing = this.records.get(approvalId);
    if (
      existing === undefined ||
      existing.organizationId !== organizationId ||
      existing.status !== 'pending'
    ) {
      return undefined;
    }
    const updated: ApprovalRecord = { ...existing, status: 'expired', updatedAt: now };
    this.records.set(existing.id, updated);
    return updated;
  }

  async escalateOverduePendingScoped(
    organizationId: string,
    olderThan: Date,
    escalatedAt: Date,
    escalatedTo: string
  ): Promise<readonly ApprovalRecord[]> {
    const escalated: ApprovalRecord[] = [];
    for (const [id, record] of this.records.entries()) {
      if (
        record.organizationId === organizationId &&
        record.status === 'pending' &&
        record.escalatedAt === null &&
        record.createdAt.getTime() <= olderThan.getTime()
      ) {
        const updated: ApprovalRecord = {
          ...record,
          escalatedAt,
          escalatedTo,
          updatedAt: escalatedAt,
        };
        this.records.set(id, updated);
        escalated.push(updated);
      }
    }
    return escalated;
  }

  async revokePendingApprovalScoped(
    input: RevokeApprovalRecordInput
  ): Promise<ApprovalRecord | undefined> {
    const existing = this.records.get(input.approvalId);
    if (
      existing === undefined ||
      existing.organizationId !== input.organizationId ||
      existing.status !== 'pending'
    ) {
      return undefined;
    }
    const updated: ApprovalRecord = {
      ...existing,
      status: 'revoked',
      revokedBy: input.revokedBy,
      revokedAt: input.revokedAt,
      revokeReason: input.reason,
      updatedAt: input.revokedAt,
    };
    this.records.set(existing.id, updated);
    return updated;
  }

  seedCreatedAt(approvalId: string, createdAt: Date): void {
    const existing = this.records.get(approvalId);
    if (existing !== undefined) {
      this.records.set(approvalId, { ...existing, createdAt });
    }
  }
}

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const EXEC_1 = '33333333-3333-4333-8333-333333333333';
const APPROVER_A: AuthenticatedUser = {
  userId: asUserId('44444444-4444-4444-8444-444444444444'),
  email: 'approver@nexus.dev',
  organizationId: asOrganizationId(ORG_A),
  role: 'approver',
};
const APPROVER_B: AuthenticatedUser = {
  userId: asUserId('55555555-5555-4555-8555-555555555555'),
  email: 'approver-b@nexus.dev',
  organizationId: asOrganizationId(ORG_B),
  role: 'approver',
};

describe('Phase 25 ApprovalsService unit tests', () => {
  it('creates approval with 1h expiry, Slack/Email stub notification, audit trail, and approves/rejects cleanly', async () => {
    const store = new InMemoryApprovalsStore();
    const notifier = new StubApprovalNotifier();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const service = new ApprovalsService(
      store,
      { recordSecurityEvent } as unknown as AuditService,
      notifier
    );

    const t0 = new Date('2026-12-04T10:00:00.000Z');
    const created = await service.createApproval({
      organizationId: ORG_A,
      now: t0,
      dto: {
        executionId: EXEC_1,
        action: 'rollback-deployment',
        reason: 'Rollback checkout-service to rev-41 after DB connection exhaustion',
        riskLevel: 'high',
        proposedBy: 'agent-remediation-1',
        ttlSeconds: 3600,
        context: {
          whatAction: 'Rollback checkout-service rev-42 -> rev-41',
          why: '92% confidence RCA match',
          system: 'checkout-service',
          targetResource: 'deployment/checkout-service',
          evidence: ['FATAL: connection slots reserved', 'Deployed at 09:50Z'],
          permissionsRequired: ['executions:approve'],
        },
      },
    });

    expect(created.status).toBe('pending');
    expect(new Date(created.expiresAt).getTime() - t0.getTime()).toBe(3_600_000);
    expect(notifier.getDeliveredNotifications()).toHaveLength(1);
    expect(notifier.getDeliveredNotifications()[0]?.channels).toEqual(['slack', 'email']);

    const pending = await service.listPendingApprovals(ORG_A, new Date('2026-12-04T10:15:00.000Z'));
    expect(pending).toHaveLength(1);
    expect(pending[0]?.context.evidence).toHaveLength(2);

    // Cross-tenant isolation check
    await expect(
      service.decideApproval({
        user: APPROVER_B,
        approvalId: created.id,
        dto: { decision: 'approve', comment: 'Cross-tenant attempt' },
      })
    ).rejects.toBeInstanceOf(NotFoundException);

    const approved = await service.decideApproval({
      user: APPROVER_A,
      approvalId: created.id,
      dto: { decision: 'approve', comment: 'Verified rollback window with on-call SRE' },
      ipAddress: '10.0.0.15',
      now: new Date('2026-12-04T10:20:00.000Z'),
    });

    expect(approved.status).toBe('approved');
    expect(approved.decidedBy).toBe(APPROVER_A.userId);
    expect(approved.comment).toBe('Verified rollback window with on-call SRE');
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG_A,
        actorUserId: APPROVER_A.userId,
        action: 'APPROVAL_APPROVED',
        outcome: 'allowed',
      })
    );

    // Terminal state cannot be re-decided
    await expect(
      service.decideApproval({
        user: APPROVER_A,
        approvalId: created.id,
        dto: { decision: 'reject', comment: 'Too late' },
      })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('auto-expires and rejects approval requests older than 1 hour', async () => {
    const store = new InMemoryApprovalsStore();
    const notifier = new StubApprovalNotifier();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-exp' });
    const service = new ApprovalsService(
      store,
      { recordSecurityEvent } as unknown as AuditService,
      notifier
    );

    const t0 = new Date('2026-12-04T10:00:00.000Z');
    const created = await service.createApproval({
      organizationId: ORG_A,
      now: t0,
      dto: {
        executionId: EXEC_1,
        action: 'restart-service',
        reason: 'Restart hung worker pods',
        riskLevel: 'high',
        proposedBy: 'agent-1',
        ttlSeconds: 3600,
      },
    });

    // Attempting decision after 61 minutes auto-expires and throws ConflictException
    const tExpired = new Date('2026-12-04T11:01:00.000Z');
    await expect(
      service.decideApproval({
        user: APPROVER_A,
        approvalId: created.id,
        dto: { decision: 'approve' },
        now: tExpired,
      })
    ).rejects.toBeInstanceOf(ConflictException);

    // Pending sweep excludes expired items cleanly
    const second = await service.createApproval({
      organizationId: ORG_A,
      now: t0,
      dto: {
        executionId: EXEC_1,
        action: 'scale-resource',
        reason: 'Scale replicas',
        riskLevel: 'medium',
        proposedBy: 'agent-1',
        ttlSeconds: 3600,
      },
    });
    const remainingPending = await service.listPendingApprovals(ORG_A, tExpired);
    expect(remainingPending).toEqual([]);
    const expiredItem = await store.findApprovalByIdScoped(ORG_A, second.id);
    expect(expiredItem?.status).toBe('expired');
  });

  it('Phase 26: escalates after 30 minutes, revokes, bulk-decides low-risk only, serves details history, templates, and analytics', async () => {
    const store = new InMemoryApprovalsStore();
    const notifier = new StubApprovalNotifier();
    const listAuditLogs = vi.fn().mockResolvedValue([
      {
        id: 'audit-evt-1',
        organizationId: ORG_A,
        actorUserId: APPROVER_A.userId,
        actorEmail: APPROVER_A.email,
        action: 'APPROVAL_REQUESTED',
        resource: '/api/v1/approvals/1',
        requiredPermission: 'executions:approve',
        outcome: 'allowed',
        reason: 'Requested',
        requestId: null,
        ipAddress: '127.0.0.1',
        createdAt: '2026-12-04T10:00:00.000Z',
      },
    ]);
    const service = new ApprovalsService(
      store,
      {
        recordSecurityEvent: vi.fn().mockResolvedValue({ id: 'audit-evt' }),
        listAuditLogs,
      } as unknown as AuditService,
      notifier
    );

    const t0 = new Date('2026-12-04T10:00:00.000Z');
    const highRisk = await service.createApproval({
      organizationId: ORG_A,
      now: t0,
      dto: {
        executionId: EXEC_1,
        action: 'restart-service',
        reason: 'Restart gateway',
        riskLevel: 'high',
        proposedBy: 'agent-1',
        ttlSeconds: 3600,
      },
    });
    store.seedCreatedAt(highRisk.id, t0);

    // After 35 minutes, escalation promotes to org-admin
    const tEscalated = new Date('2026-12-04T10:35:00.000Z');
    const escalated = await service.escalateOverdueApprovals(ORG_A, tEscalated);
    expect(escalated).toHaveLength(1);
    expect(escalated[0]?.escalated).toBe(true);
    expect(escalated[0]?.escalatedTo).toBe('org-admin');

    const details = await service.getApprovalDetails(ORG_A, highRisk.id, tEscalated);
    expect(details.escalated).toBe(true);
    expect(details.decisionHistory).toHaveLength(1);

    // Revoke transitions pending -> revoked cleanly
    const revoked = await service.revokeApproval({
      user: APPROVER_A,
      approvalId: highRisk.id,
      reason: 'Superseded by manual intervention',
      now: tEscalated,
    });
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokeReason).toBe('Superseded by manual intervention');

    // Bulk decision allowed for low-risk batch, blocked if medium/high included
    const low1 = await service.createApproval({
      organizationId: ORG_A,
      now: t0,
      dto: {
        executionId: EXEC_1,
        action: 'scale-resource',
        reason: 'Scale +1',
        riskLevel: 'low',
        proposedBy: 'agent-1',
        ttlSeconds: 3600,
      },
    });
    const low2 = await service.createApproval({
      organizationId: ORG_A,
      now: t0,
      dto: {
        executionId: EXEC_1,
        action: 'scale-resource',
        reason: 'Scale +2',
        riskLevel: 'low',
        proposedBy: 'agent-2',
        ttlSeconds: 3600,
      },
    });
    const med1 = await service.createApproval({
      organizationId: ORG_A,
      now: t0,
      dto: {
        executionId: EXEC_1,
        action: 'restart-service',
        reason: 'Restart Staging',
        riskLevel: 'medium',
        proposedBy: 'agent-3',
        ttlSeconds: 3600,
      },
    });

    await expect(
      service.bulkDecideApprovals({
        user: APPROVER_A,
        dto: { approvalIds: [low1.id, med1.id], decision: 'approve' },
        now: t0,
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    const bulk = await service.bulkDecideApprovals({
      user: APPROVER_A,
      dto: { approvalIds: [low1.id, low2.id], decision: 'approve', comment: 'Low risk batch OK' },
      now: new Date('2026-12-04T10:05:00.000Z'),
    });
    expect(bulk.updatedCount).toBe(2);
    expect(bulk.items.every((item) => item.status === 'approved')).toBe(true);

    expect(service.getApprovalTemplates().length).toBeGreaterThanOrEqual(3);
    const analytics = await service.getApprovalAnalytics(
      ORG_A,
      new Date('2026-12-04T10:10:00.000Z')
    );
    expect(analytics.totalCount).toBe(4);
    expect(analytics.statusCounts.approved).toBe(2);
    expect(analytics.statusCounts.revoked).toBe(1);
    expect(analytics.statusCounts.pending).toBe(1);
    expect(analytics.approvalRate).toBe(1);
    expect(analytics.approverWorkload[0]?.userId).toBe(APPROVER_A.userId);
  });
});

describe('Phase 76 workflow approval binding', () => {
  it('requires plan identity/version and forwards stored scope and expiry to Temporal', async () => {
    const store = new InMemoryApprovalsStore();
    const signalApprovalDecision = vi.fn().mockResolvedValue(undefined);
    const service = new ApprovalsService(
      store,
      { recordSecurityEvent: vi.fn().mockResolvedValue({}) } as unknown as AuditService,
      new StubApprovalNotifier(),
      { signalApprovalDecision } as unknown as TemporalService
    );
    const now = new Date();
    const context = {
      whatAction: 'Restart',
      why: 'Recovery',
      system: 'api',
      evidence: [],
      permissionsRequired: ['executions:approve'],
      temporalWorkflowId: 'workflow',
    };
    const dto = {
      executionId: EXEC_1,
      action: 'restart-service',
      reason: 'Recovery',
      riskLevel: 'high' as const,
      proposedBy: 'planner',
      ttlSeconds: 3600,
      context,
    };
    await expect(service.createApproval({ organizationId: ORG_A, dto, now })).rejects.toThrow(
      'remediationPlanVersion'
    );
    const version = new Date(now.getTime() - 1000).toISOString();
    const created = await service.createApproval({
      organizationId: ORG_A,
      dto: {
        ...dto,
        context: { ...context, remediationPlanId: EXEC_1, remediationPlanVersion: version },
      },
      now,
    });
    await service.decideApproval({
      user: APPROVER_A,
      approvalId: created.id,
      dto: { decision: 'approve' },
      now,
    });
    expect(signalApprovalDecision).toHaveBeenCalledWith(
      'workflow',
      expect.objectContaining({
        organizationId: ORG_A,
        executionId: EXEC_1,
        planId: EXEC_1,
        planVersion: version,
        decidedAt: now.toISOString(),
        expiresAt: created.expiresAt,
      })
    );
  });
});
