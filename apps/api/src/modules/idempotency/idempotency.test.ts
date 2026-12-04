import 'reflect-metadata';

import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  InMemoryIdempotencyStore,
  executeWithIdempotency,
  generateIdempotencyKey,
  isValidIdempotencyKeyUuid,
} from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';

import { IdempotencyService } from './idempotency.service';

describe('Phase 29 Idempotency Key unit tests', () => {
  it('generates deterministic valid UUID keys scoped by orgId + actionType + resourceId + time bucket', () => {
    const k1 = generateIdempotencyKey({
      organizationId: 'org-1',
      actionType: 'restart-service',
      resourceId: 'svc-checkout',
      timestampMs: 1_749_999_970_000,
      bucketMs: 60_000,
    });
    const k2 = generateIdempotencyKey({
      organizationId: 'org-1',
      actionType: 'restart-service',
      resourceId: 'svc-checkout',
      timestampMs: 1_749_999_990_000,
      bucketMs: 60_000,
    });
    const kNextBucket = generateIdempotencyKey({
      organizationId: 'org-1',
      actionType: 'restart-service',
      resourceId: 'svc-checkout',
      timestampMs: 1_750_000_030_000,
      bucketMs: 60_000,
    });

    expect(isValidIdempotencyKeyUuid(k1)).toBe(true);
    expect(k1).toBe(k2);
    expect(kNextBucket).not.toBe(k1);
    expect(DEFAULT_IDEMPOTENCY_TTL_SECONDS).toBe(86_400);
  });

  it('returns cached result without duplicate side effects, rejects mismatched payloads, and audits violations', async () => {
    const store = new InMemoryIdempotencyStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-idem' });
    const service = new IdempotencyService(store, {
      recordSecurityEvent,
    } as unknown as AuditService);

    const idemKey = generateIdempotencyKey({
      organizationId: 'org-1',
      actionType: 'POST:/api/v1/executions',
      resourceId: 'exec-1',
    });

    let sideEffects = 0;
    const first = await service.executeIdempotentRequest({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      actorEmail: 'dev@nexus.dev',
      idempotencyKey: idemKey,
      required: true,
      actionType: 'POST:/api/v1/executions',
      resource: '/api/v1/executions',
      requestPayload: { workflowVersionId: 'wf-v1', input: { service: 'api' } },
      execute: async () => {
        sideEffects += 1;
        return { executionId: 'exec-1', status: 'pending' };
      },
    });
    expect(first.deduplicated).toBe(false);
    expect(sideEffects).toBe(1);

    // Identical payload (even with different key ordering) replays cached result cleanly
    const replay = await service.executeIdempotentRequest({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      actorEmail: 'dev@nexus.dev',
      idempotencyKey: idemKey,
      required: true,
      actionType: 'POST:/api/v1/executions',
      resource: '/api/v1/executions',
      requestPayload: { input: { service: 'api' }, workflowVersionId: 'wf-v1' },
      execute: async () => {
        sideEffects += 1;
        return { executionId: 'exec-should-not-run', status: 'pending' };
      },
    });
    expect(replay.deduplicated).toBe(true);
    expect(replay.result).toEqual({ executionId: 'exec-1', status: 'pending' });
    expect(sideEffects).toBe(1);

    // Same key with mutated payload raises ConflictException and logs violation to audit trail
    await expect(
      service.executeIdempotentRequest({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        actorEmail: 'dev@nexus.dev',
        idempotencyKey: idemKey,
        required: true,
        actionType: 'POST:/api/v1/executions',
        resource: '/api/v1/executions',
        requestPayload: { workflowVersionId: 'wf-v2', input: { service: 'api' } },
        execute: async () => ({ executionId: 'x' }),
      })
    ).rejects.toBeInstanceOf(ConflictException);

    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
        outcome: 'denied',
      })
    );

    // Invalid UUID rejected and audited
    await expect(
      service.executeIdempotentRequest({
        organizationId: 'org-1',
        idempotencyKey: 'not-a-uuid',
        required: true,
        actionType: 'POST:/api/v1/executions',
        resource: '/api/v1/executions',
        requestPayload: {},
        execute: async () => ({}),
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'IDEMPOTENCY_KEY_INVALID',
        outcome: 'denied',
      })
    );
  });

  it('supports shared executeWithIdempotency wrapper for external service calls', async () => {
    const store = new InMemoryIdempotencyStore();
    const key = generateIdempotencyKey({
      organizationId: 'org-ext',
      actionType: 'pagerduty:ack',
      resourceId: 'inc-99',
    });

    let externalCalls = 0;
    const call1 = await executeWithIdempotency({
      store,
      organizationId: 'org-ext',
      actionType: 'pagerduty:ack',
      idempotencyKey: key,
      requestPayload: { incidentId: 'inc-99' },
      execute: async () => {
        externalCalls += 1;
        return { acknowledged: true };
      },
    });
    const call2 = await executeWithIdempotency({
      store,
      organizationId: 'org-ext',
      actionType: 'pagerduty:ack',
      idempotencyKey: key,
      requestPayload: { incidentId: 'inc-99' },
      execute: async () => {
        externalCalls += 1;
        return { acknowledged: true };
      },
    });

    expect(call1.deduplicated).toBe(false);
    expect(call2.deduplicated).toBe(true);
    expect(externalCalls).toBe(1);
  });
});
