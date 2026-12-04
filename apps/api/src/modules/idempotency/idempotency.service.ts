/**
 * @nexus/api - Idempotency Service
 * Phase 29: Key validation, deduplication, mismatch violation auditing & 24h TTL
 */

import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';

import {
  DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  type DuplicatePreventedEvent,
  type IdempotencyMetrics,
  type IdempotencyStore,
  buildIdempotencyPartitionKey,
  hashIdempotentPayload,
  isValidIdempotencyKeyUuid,
} from '@nexus/shared';

import { AuditService } from '../audit/audit.service';

export const IDEMPOTENCY_STORE_TOKEN = 'NEXUS_IDEMPOTENCY_STORE';

@Injectable()
export class IdempotencyService {
  constructor(
    @Inject(IDEMPOTENCY_STORE_TOKEN) private readonly store: IdempotencyStore,
    private readonly auditService: AuditService
  ) {}

  async executeIdempotentRequest<T>(params: {
    readonly organizationId: string;
    readonly actorUserId?: string | null | undefined;
    readonly actorEmail?: string | undefined;
    readonly idempotencyKey: string | undefined;
    readonly required?: boolean | undefined;
    readonly actionType: string;
    readonly resource: string;
    readonly requestPayload: unknown;
    readonly statusCode?: number | undefined;
    readonly ttlSeconds?: number | undefined;
    readonly ipAddress?: string | undefined;
    readonly execute: () => Promise<T>;
  }): Promise<{ readonly result: T; readonly deduplicated: boolean }> {
    const rawKey = params.idempotencyKey?.trim();
    if (rawKey === undefined || rawKey.length === 0) {
      if (params.required === true) {
        await this.auditService.recordSecurityEvent({
          organizationId: params.organizationId,
          actorUserId: params.actorUserId ?? null,
          actorEmail: params.actorEmail ?? null,
          action: 'IDEMPOTENCY_KEY_MISSING',
          resource: params.resource,
          requiredPermission: null,
          outcome: 'denied',
          reason: `Missing required Idempotency-Key header for ${params.actionType}`,
          ipAddress: params.ipAddress ?? null,
        });
        throw new BadRequestException('Missing required Idempotency-Key UUID header');
      }
      return { result: await params.execute(), deduplicated: false };
    }

    if (!isValidIdempotencyKeyUuid(rawKey)) {
      await this.auditService.recordSecurityEvent({
        organizationId: params.organizationId,
        actorUserId: params.actorUserId ?? null,
        actorEmail: params.actorEmail ?? null,
        action: 'IDEMPOTENCY_KEY_INVALID',
        resource: params.resource,
        requiredPermission: null,
        outcome: 'denied',
        reason: `Malformed Idempotency-Key "${rawKey}": expected RFC 4122 UUID`,
        ipAddress: params.ipAddress ?? null,
      });
      throw new BadRequestException(`Invalid Idempotency-Key "${rawKey}": must be a valid UUID`);
    }

    const partitionKey = buildIdempotencyPartitionKey(
      params.organizationId,
      params.actionType,
      rawKey
    );
    const requestHash = hashIdempotentPayload(params.requestPayload);
    const existing = await this.store.get(partitionKey);

    if (existing !== undefined) {
      if (existing.requestHash !== requestHash) {
        await this.store.recordCollision();
        await this.auditService.recordSecurityEvent({
          organizationId: params.organizationId,
          actorUserId: params.actorUserId ?? null,
          actorEmail: params.actorEmail ?? null,
          action: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
          resource: params.resource,
          requiredPermission: null,
          outcome: 'denied',
          reason: `Idempotency violation: key "${rawKey}" reused with a different request payload`,
          ipAddress: params.ipAddress ?? null,
        });
        throw new ConflictException(
          `Idempotency key "${rawKey}" was already used with a different request payload`
        );
      }

      await this.store.recordDuplicateHit({
        organizationId: params.organizationId,
        idempotencyKey: rawKey,
        actionType: params.actionType,
        detectedAt: new Date().toISOString(),
      });

      return {
        result: existing.result as T,
        deduplicated: true,
      };
    }

    const result = await params.execute();
    const ttlSeconds = params.ttlSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SECONDS;
    const now = new Date();
    await this.store.set(
      {
        partitionKey,
        idempotencyKey: rawKey,
        organizationId: params.organizationId,
        actionType: params.actionType,
        requestHash,
        statusCode: params.statusCode ?? 200,
        result,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + ttlSeconds * 1000).toISOString(),
      },
      ttlSeconds
    );

    return { result, deduplicated: false };
  }

  async getMetrics(): Promise<IdempotencyMetrics> {
    return this.store.getMetrics();
  }

  async cleanupExpired(now?: Date): Promise<number> {
    return this.store.deleteExpired(now);
  }

  async listRecentDuplicates(
    organizationId: string,
    limit = 20
  ): Promise<readonly DuplicatePreventedEvent[]> {
    return this.store.listRecentDuplicates(organizationId, limit);
  }
}
