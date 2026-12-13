/**
 * @nexus/api - PostgreSQL Audit Log Store (Drizzle ORM)
 * Phase 12: Tenant-scoped audit persistence for RBAC permission checks
 */

import { Injectable } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';

import { auditLogs } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import { AUDIT_APPEND_ONLY_SQL } from './audit-integrity';
import { type AuditLogRecord, AuditStore, type CreateAuditLogInput } from './audit.store';

const AUDIT_SELECT_COLUMNS = {
  id: auditLogs.id,
  organizationId: auditLogs.organizationId,
  actorUserId: auditLogs.actorUserId,
  actorEmail: auditLogs.actorEmail,
  action: auditLogs.action,
  resource: auditLogs.resource,
  requiredPermission: auditLogs.requiredPermission,
  outcome: auditLogs.outcome,
  reason: auditLogs.reason,
  requestId: auditLogs.requestId,
  ipAddress: auditLogs.ipAddress,
  createdAt: auditLogs.createdAt,
} as const;

@Injectable()
export class PostgresAuditStore extends TenantScopedPgRepository implements AuditStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  private integrityReady: Promise<void> | undefined;
  private async ensureIntegrity(): Promise<void> {
    this.integrityReady ??= this.databaseService
      .getClient()
      .pool.query(AUDIT_APPEND_ONLY_SQL)
      .then(() => undefined)
      .catch((error: unknown) => {
        this.integrityReady = undefined;
        throw error;
      });
    await this.integrityReady;
  }

  async insertAuditLog(input: CreateAuditLogInput): Promise<AuditLogRecord> {
    await this.ensureIntegrity();
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const [created] = await db
      .insert(auditLogs)
      .values({
        organizationId: scopedOrgId,
        actorUserId: input.actorUserId ?? null,
        actorEmail: input.actorEmail ?? null,
        action: input.action,
        resource: input.resource,
        requiredPermission: input.requiredPermission ?? null,
        outcome: input.outcome,
        reason: input.reason,
        requestId: input.requestId ?? null,
        ipAddress: input.ipAddress ?? null,
      })
      .returning(AUDIT_SELECT_COLUMNS);

    if (created === undefined) {
      throw new Error('Failed to persist audit log entry');
    }

    return created;
  }

  async listAuditLogsScoped(
    organizationId: string,
    limit = 50,
    resource?: string
  ): Promise<readonly AuditLogRecord[]> {
    await this.ensureIntegrity();
    const db = this.databaseService.getDb();
    const boundedLimit = Math.min(Math.max(limit, 1), 200);
    const resourceFilter =
      resource !== undefined && resource.trim().length > 0
        ? eq(auditLogs.resource, resource)
        : undefined;
    const rows = await db
      .select(AUDIT_SELECT_COLUMNS)
      .from(auditLogs)
      .where(this.scopeWhere(auditLogs.organizationId, organizationId, resourceFilter))
      .orderBy(desc(auditLogs.createdAt))
      .limit(boundedLimit);

    return rows.map((row) =>
      this.assertRecordBelongsToOrg(organizationId, row, 'LIST_AUDIT_LOGS', 'audit_logs')
    );
  }
}
