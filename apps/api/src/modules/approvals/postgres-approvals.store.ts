/**
 * @nexus/api - PostgreSQL Approvals Store (Drizzle ORM)
 * Phase 25 & Phase 26: Tenant-scoped atomic approval lifecycle persistence
 */

import { Injectable } from '@nestjs/common';
import { desc, eq, isNull, lte } from 'drizzle-orm';

import { type ApprovalRequestRow, approvalRequests } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type ApprovalRecord,
  ApprovalsStore,
  type CreateApprovalRecordInput,
  type DecideApprovalRecordInput,
  type RevokeApprovalRecordInput,
} from './approvals.store';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const APPROVAL_SELECT_COLUMNS = {
  id: approvalRequests.id,
  organizationId: approvalRequests.organizationId,
  executionId: approvalRequests.executionId,
  incidentId: approvalRequests.incidentId,
  action: approvalRequests.action,
  reason: approvalRequests.reason,
  riskLevel: approvalRequests.riskLevel,
  proposedBy: approvalRequests.proposedBy,
  status: approvalRequests.status,
  context: approvalRequests.context,
  expiresAt: approvalRequests.expiresAt,
  escalatedAt: approvalRequests.escalatedAt,
  escalatedTo: approvalRequests.escalatedTo,
  decidedBy: approvalRequests.decidedBy,
  decidedAt: approvalRequests.decidedAt,
  decisionComment: approvalRequests.decisionComment,
  decisionIp: approvalRequests.decisionIp,
  revokedBy: approvalRequests.revokedBy,
  revokedAt: approvalRequests.revokedAt,
  revokeReason: approvalRequests.revokeReason,
  createdAt: approvalRequests.createdAt,
  updatedAt: approvalRequests.updatedAt,
} as const;

function mapApprovalRow(row: ApprovalRequestRow): ApprovalRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    executionId: row.executionId,
    incidentId: row.incidentId,
    action: row.action,
    reason: row.reason,
    riskLevel: row.riskLevel,
    proposedBy: row.proposedBy,
    status: row.status,
    context: row.context,
    expiresAt: row.expiresAt,
    escalatedAt: row.escalatedAt,
    escalatedTo: row.escalatedTo,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    decisionComment: row.decisionComment,
    decisionIp: row.decisionIp,
    revokedBy: row.revokedBy,
    revokedAt: row.revokedAt,
    revokeReason: row.revokeReason,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class PostgresApprovalsStore extends TenantScopedPgRepository implements ApprovalsStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createApprovalScoped(input: CreateApprovalRecordInput): Promise<ApprovalRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const rows = await db
      .insert(approvalRequests)
      .values({
        organizationId: scopedOrgId,
        executionId: input.executionId,
        incidentId: input.incidentId,
        action: input.action,
        reason: input.reason,
        riskLevel: input.riskLevel,
        proposedBy: input.proposedBy,
        status: 'pending',
        context: input.context,
        expiresAt: input.expiresAt,
      })
      .returning(APPROVAL_SELECT_COLUMNS);

    const created = rows[0];
    if (created === undefined) {
      throw new Error('Failed to insert approval request');
    }
    return mapApprovalRow(created);
  }

  async expireOverduePendingScoped(
    organizationId: string,
    now: Date
  ): Promise<readonly ApprovalRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .update(approvalRequests)
      .set({
        status: 'expired',
        updatedAt: now,
      })
      .where(
        this.scopeWhere(
          approvalRequests.organizationId,
          scopedOrgId,
          eq(approvalRequests.status, 'pending'),
          lte(approvalRequests.expiresAt, now)
        )
      )
      .returning(APPROVAL_SELECT_COLUMNS);

    return rows.map(mapApprovalRow);
  }

  async listPendingApprovalsScoped(organizationId: string): Promise<readonly ApprovalRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select(APPROVAL_SELECT_COLUMNS)
      .from(approvalRequests)
      .where(
        this.scopeWhere(
          approvalRequests.organizationId,
          scopedOrgId,
          eq(approvalRequests.status, 'pending')
        )
      )
      .orderBy(desc(approvalRequests.createdAt));

    return rows.map(mapApprovalRow);
  }

  async listAllApprovalsScoped(organizationId: string): Promise<readonly ApprovalRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select(APPROVAL_SELECT_COLUMNS)
      .from(approvalRequests)
      .where(this.scopeWhere(approvalRequests.organizationId, scopedOrgId))
      .orderBy(desc(approvalRequests.createdAt));

    return rows.map(mapApprovalRow);
  }

  async findApprovalByIdScoped(
    organizationId: string,
    approvalId: string
  ): Promise<ApprovalRecord | undefined> {
    if (!UUID_REGEX.test(approvalId)) {
      return undefined;
    }

    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .select(APPROVAL_SELECT_COLUMNS)
      .from(approvalRequests)
      .where(
        this.scopeWhere(
          approvalRequests.organizationId,
          scopedOrgId,
          eq(approvalRequests.id, approvalId)
        )
      )
      .limit(1);

    const row = rows[0];
    return row !== undefined ? mapApprovalRow(row) : undefined;
  }

  async decidePendingApprovalScoped(
    input: DecideApprovalRecordInput
  ): Promise<ApprovalRecord | undefined> {
    if (!UUID_REGEX.test(input.approvalId)) {
      return undefined;
    }

    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const rows = await db
      .update(approvalRequests)
      .set({
        status: input.targetStatus,
        decidedBy: input.decidedBy,
        decidedAt: input.decidedAt,
        decisionComment: input.comment,
        decisionIp: input.decisionIp,
        updatedAt: input.decidedAt,
      })
      .where(
        this.scopeWhere(
          approvalRequests.organizationId,
          scopedOrgId,
          eq(approvalRequests.id, input.approvalId),
          eq(approvalRequests.status, 'pending')
        )
      )
      .returning(APPROVAL_SELECT_COLUMNS);

    const updated = rows[0];
    return updated !== undefined ? mapApprovalRow(updated) : undefined;
  }

  async markApprovalExpiredScoped(
    organizationId: string,
    approvalId: string,
    now: Date
  ): Promise<ApprovalRecord | undefined> {
    if (!UUID_REGEX.test(approvalId)) {
      return undefined;
    }

    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .update(approvalRequests)
      .set({
        status: 'expired',
        updatedAt: now,
      })
      .where(
        this.scopeWhere(
          approvalRequests.organizationId,
          scopedOrgId,
          eq(approvalRequests.id, approvalId),
          eq(approvalRequests.status, 'pending')
        )
      )
      .returning(APPROVAL_SELECT_COLUMNS);

    const updated = rows[0];
    return updated !== undefined ? mapApprovalRow(updated) : undefined;
  }

  async escalateOverduePendingScoped(
    organizationId: string,
    olderThan: Date,
    escalatedAt: Date,
    escalatedTo: string
  ): Promise<readonly ApprovalRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);

    const rows = await db
      .update(approvalRequests)
      .set({
        escalatedAt,
        escalatedTo,
        updatedAt: escalatedAt,
      })
      .where(
        this.scopeWhere(
          approvalRequests.organizationId,
          scopedOrgId,
          eq(approvalRequests.status, 'pending'),
          isNull(approvalRequests.escalatedAt),
          lte(approvalRequests.createdAt, olderThan)
        )
      )
      .returning(APPROVAL_SELECT_COLUMNS);

    return rows.map(mapApprovalRow);
  }

  async revokePendingApprovalScoped(
    input: RevokeApprovalRecordInput
  ): Promise<ApprovalRecord | undefined> {
    if (!UUID_REGEX.test(input.approvalId)) {
      return undefined;
    }

    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const rows = await db
      .update(approvalRequests)
      .set({
        status: 'revoked',
        revokedBy: input.revokedBy,
        revokedAt: input.revokedAt,
        revokeReason: input.reason,
        updatedAt: input.revokedAt,
      })
      .where(
        this.scopeWhere(
          approvalRequests.organizationId,
          scopedOrgId,
          eq(approvalRequests.id, input.approvalId),
          eq(approvalRequests.status, 'pending')
        )
      )
      .returning(APPROVAL_SELECT_COLUMNS);

    const updated = rows[0];
    return updated !== undefined ? mapApprovalRow(updated) : undefined;
  }
}
