import { createHash } from 'node:crypto';
/**
 * @nexus/api - Audit Service
 * Phase 12: Logs and queries security & RBAC permission audit events
 */

import { Injectable, Logger } from '@nestjs/common';

import type { AuditLogResponseDTO } from '@nexus/contracts';
import {
  redactSensitive,
  safeLogJson,
  type AuthenticatedUser,
  type Permission,
} from '@nexus/shared';

import { type AuditLogRecord, AuditStore, type CreateAuditLogInput } from './audit.store';

export interface PermissionDeniedAuditInput {
  readonly organizationId: string;
  readonly actorUserId?: string | null | undefined;
  readonly actorEmail?: string | undefined;
  readonly action: string;
  readonly resource: string;
  readonly requiredPermission: Permission;
  readonly reason: string;
  readonly requestId?: string | undefined;
  readonly ipAddress?: string | undefined;
}

function toAuditLogResponse(record: AuditLogRecord): AuditLogResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    actorUserId: record.actorUserId,
    actorEmail: record.actorEmail,
    action: record.action,
    resource: record.resource,
    requiredPermission: record.requiredPermission,
    outcome: record.outcome,
    reason: record.reason,
    requestId: record.requestId,
    ipAddress: record.ipAddress,
    createdAt: record.createdAt.toISOString(),
  };
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly auditStore: AuditStore) {}

  async recordPermissionDenied(input: PermissionDeniedAuditInput): Promise<AuditLogRecord> {
    this.logger.warn(
      safeLogJson({
        event: 'permission_check_failed',
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        action: input.action,
        resource: input.resource,
        requiredPermission: input.requiredPermission,
        requestId: input.requestId,
      })
    );

    return this.auditStore.insertAuditLog({
      organizationId: input.organizationId,
      actorUserId: input.actorUserId ?? null,
      actorEmail: input.actorEmail ?? null,
      action: input.action,
      resource: input.resource,
      requiredPermission: input.requiredPermission,
      outcome: 'denied',
      reason: input.reason,
      requestId: input.requestId ?? null,
      ipAddress: input.ipAddress ?? null,
    });
  }

  async recordSecurityEvent(input: CreateAuditLogInput): Promise<AuditLogRecord> {
    this.logger.log(
      safeLogJson({
        event: 'audit_event',
        organizationId: input.organizationId,
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        resource: input.resource,
        outcome: input.outcome,
      })
    );

    return this.auditStore.insertAuditLog(input);
  }

  async exportEvidence(
    actor: AuthenticatedUser
  ): Promise<{
    manifest: {
      version: number;
      organizationId: string;
      count: number;
      complete: boolean;
      retention: string;
      sha256: string;
      accessEventId: string;
    };
    records: unknown[];
  }> {
    const rows = await this.auditStore.listAuditLogsScoped(actor.organizationId, 200);
    if (rows.some((row) => row.organizationId !== actor.organizationId))
      throw new Error('Audit export tenant mismatch');
    const records = rows.map((row) =>
      redactSensitive({
        ...toAuditLogResponse(row),
        ipAddress: row.ipAddress === null ? null : '[REDACTED]',
      })
    );
    const sha256 = createHash('sha256').update(JSON.stringify(records)).digest('hex');
    const access = await this.auditStore.insertAuditLog({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      action: 'audit.export',
      resource: 'audit/evidence',
      outcome: 'allowed',
      reason: `Exported ${records.length} records; sha256=${sha256}`,
    });
    return {
      manifest: {
        version: 1,
        organizationId: actor.organizationId,
        count: records.length,
        complete: rows.length < 200,
        retention: 'append-only; retained until operator-managed archive migration',
        sha256,
        accessEventId: access.id,
      },
      records,
    };
  }

  async listAuditLogs(
    organizationId: string,
    limit = 50,
    resource?: string
  ): Promise<readonly AuditLogResponseDTO[]> {
    const rows = await this.auditStore.listAuditLogsScoped(organizationId, limit, resource);
    return rows.map(toAuditLogResponse);
  }
}
