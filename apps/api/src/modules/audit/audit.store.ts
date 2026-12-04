/**
 * @nexus/api - Audit Log Persistence Abstraction
 * Phase 12: User Management, RBAC & Permission Failure Auditing
 */

import type { Permission } from '@nexus/shared';

export interface AuditLogRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly actorUserId: string | null;
  readonly actorEmail: string | null;
  readonly action: string;
  readonly resource: string;
  readonly requiredPermission: Permission | null;
  readonly outcome: 'allowed' | 'denied';
  readonly reason: string;
  readonly requestId: string | null;
  readonly ipAddress: string | null;
  readonly createdAt: Date;
}

export interface CreateAuditLogInput {
  readonly organizationId: string;
  readonly actorUserId?: string | null | undefined;
  readonly actorEmail?: string | null | undefined;
  readonly action: string;
  readonly resource: string;
  readonly requiredPermission?: Permission | null | undefined;
  readonly outcome: 'allowed' | 'denied';
  readonly reason: string;
  readonly requestId?: string | null | undefined;
  readonly ipAddress?: string | null | undefined;
}

export abstract class AuditStore {
  abstract insertAuditLog(input: CreateAuditLogInput): Promise<AuditLogRecord>;

  abstract listAuditLogsScoped(
    organizationId: string,
    limit?: number,
    resource?: string
  ): Promise<readonly AuditLogRecord[]>;
}
