import 'reflect-metadata';
import net from 'node:net';

import {
  BadRequestException,
  type CallHandler,
  ConflictException,
  type ExecutionContext,
} from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  InMemoryIdempotencyStore,
  TcpRedisClient,
  buildIdempotencyPartitionKey,
  executeWithIdempotency,
  generateIdempotencyKey,
  hashIdempotentPayload,
  isValidIdempotencyKeyUuid,
} from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';
import type { OrganizationsStore } from '../organizations/organizations.store';

import {
  HybridIdempotencyStore,
  type IdempotencyMongoCollection,
} from './hybrid-idempotency.store';
import { IdempotencyController } from './idempotency.controller';
import { IdempotencyInterceptor } from './idempotency.interceptor';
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

function parseRespCommand(chunk: string): readonly string[] {
  const lines = chunk.split('\r\n');
  const firstLine = lines[0];
  if (!firstLine?.startsWith('*')) {
    return [];
  }
  const argCount = Number(lines[0].slice(1));
  const args: string[] = [];
  let idx = 1;
  for (let i = 0; i < argCount; i += 1) {
    idx += 1; // skip $<len>
    args.push(lines[idx] ?? '');
    idx += 1;
  }
  return args;
}

describe('Phase 30 Idempotency Storage, Fallback & Monitoring unit tests', () => {
  it('communicates with RESP2 Redis over TCP including SET EX, GET, TTL, and DEL', async () => {
    const kv = new Map<string, { value: string; expiresAtMs: number }>();

    const server = net.createServer((socket) => {
      socket.on('data', (buf) => {
        const args = parseRespCommand(buf.toString('utf8'));
        const cmd = (args[0] ?? '').toUpperCase();

        if (cmd === 'PING') {
          socket.write('+PONG\r\n');
        } else if (cmd === 'SET' && args[1] !== undefined && args[2] !== undefined) {
          const ttlSeconds = Number(args[4] ?? 60);
          kv.set(args[1], {
            value: args[2],
            expiresAtMs: Date.now() + ttlSeconds * 1000,
          });
          socket.write('+OK\r\n');
        } else if (cmd === 'GET' && args[1] !== undefined) {
          const entry = kv.get(args[1]);
          if (entry === undefined || entry.expiresAtMs <= Date.now()) {
            socket.write('$-1\r\n');
          } else {
            const len = Buffer.byteLength(entry.value, 'utf8');
            socket.write(`$${len}\r\n${entry.value}\r\n`);
          }
        } else if (cmd === 'TTL' && args[1] !== undefined) {
          const entry = kv.get(args[1]);
          const remaining =
            entry === undefined
              ? -2
              : Math.max(0, Math.ceil((entry.expiresAtMs - Date.now()) / 1000));
          socket.write(`:${remaining}\r\n`);
        } else if (cmd === 'DEL' && args[1] !== undefined) {
          const removed = kv.delete(args[1]) ? 1 : 0;
          socket.write(`:${removed}\r\n`);
        } else {
          socket.write('-ERR unknown command\r\n');
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as net.AddressInfo;
    const client = new TcpRedisClient({ host: '127.0.0.1', port: address.port });

    try {
      expect(await client.ping()).toBe(true);
      await client.setEx('nexus:idem:test', 120, JSON.stringify({ ok: true }));
      expect(await client.get('nexus:idem:test')).toBe('{"ok":true}');
      expect(await client.ttl('nexus:idem:test')).toBeGreaterThan(0);
      expect(await client.del('nexus:idem:test')).toBe(1);
      expect(await client.get('nexus:idem:test')).toBeNull();
    } finally {
      await client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('falls back to MongoDB when Redis is unreachable, tracks metrics, and cleans expired keys', async () => {
    const mongoDocs = new Map<string, Record<string, unknown>>();
    const mongoCollection: IdempotencyMongoCollection = {
      findOne: async (filter) => {
        const key = String(filter['partitionKey'] ?? '');
        const doc = mongoDocs.get(key);
        return doc !== undefined ? (doc as never) : null;
      },
      updateOne: async (filter, update) => {
        const key = String(filter['partitionKey'] ?? '');
        const $set = (update['$set'] ?? {}) as Record<string, unknown>;
        mongoDocs.set(key, $set);
        return { acknowledged: true };
      },
      deleteMany: async (filter) => {
        let deleted = 0;
        const expiresFilter = filter['expiresAt'] as { $lte?: Date } | undefined;
        const partitionFilter = filter['partitionKey'];
        for (const [k, doc] of mongoDocs.entries()) {
          if (typeof partitionFilter === 'string' && k === partitionFilter) {
            mongoDocs.delete(k);
            deleted += 1;
          } else if (expiresFilter?.$lte !== undefined) {
            const exp = doc['expiresAt'];
            const expMs = exp instanceof Date ? exp.getTime() : Date.parse(String(exp));
            if (expMs <= expiresFilter.$lte.getTime()) {
              mongoDocs.delete(k);
              deleted += 1;
            }
          }
        }
        return { deletedCount: deleted };
      },
      countDocuments: async () => mongoDocs.size,
    };

    const fallbackReasons: string[] = [];
    const store = new HybridIdempotencyStore({
      redisClient: {
        ping: async (): Promise<boolean> => false,
        get: async (): Promise<string | null> => {
          throw new Error('ECONNREFUSED');
        },
        setEx: async (): Promise<void> => {
          throw new Error('ECONNREFUSED');
        },
        del: async (): Promise<number> => 0,
        ttl: async (): Promise<number> => -2,
        close: async (): Promise<void> => undefined,
      },
      mongoCollection,
      onFallback: (reason): void => {
        fallbackReasons.push(reason);
      },
    });

    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'audit-1' });
    const service = new IdempotencyService(store, {
      recordSecurityEvent,
    } as unknown as AuditService);

    const idemKey = generateIdempotencyKey({
      organizationId: 'org-fb',
      actionType: 'POST:/api/v1/executions',
      resourceId: 'exec-fb',
    });

    await service.executeIdempotentRequest({
      organizationId: 'org-fb',
      idempotencyKey: idemKey,
      required: true,
      actionType: 'POST:/api/v1/executions',
      resource: '/api/v1/executions',
      requestPayload: { step: 1 },
      ttlSeconds: 300,
      execute: async () => ({ id: 'exec-fb' }),
    });

    await service.executeIdempotentRequest({
      organizationId: 'org-fb',
      idempotencyKey: idemKey,
      required: true,
      actionType: 'POST:/api/v1/executions',
      resource: '/api/v1/executions',
      requestPayload: { step: 1 },
      ttlSeconds: 300,
      execute: async () => ({ id: 'should-not-run' }),
    });

    // Inject already-expired record to test cleanup endpoint
    const expiredPartition = buildIdempotencyPartitionKey('org-fb', 'POST:/old', idemKey);
    mongoDocs.set(expiredPartition, {
      partitionKey: expiredPartition,
      idempotencyKey: idemKey,
      organizationId: 'org-fb',
      actionType: 'POST:/old',
      requestHash: hashIdempotentPayload({ old: true }),
      statusCode: 200,
      result: { ok: true },
      createdAt: new Date(Date.now() - 10_000).toISOString(),
      expiresAt: new Date(Date.now() - 1_000),
    });

    const controller = new IdempotencyController(service, {
      recordSecurityEvent,
    } as unknown as AuditService);

    const dashboard = await controller.getMetrics(
      {
        userId: 'user-admin',
        email: 'admin@nexus.dev',
        organizationId: 'org-fb',
        roles: ['org-admin'],
        permissions: ['executions:read', 'settings:write'],
      },
      '10'
    );

    expect(fallbackReasons.length).toBeGreaterThanOrEqual(2);
    expect(dashboard.metrics.backend).toBe('mongodb');
    expect(dashboard.metrics.hits).toBe(1);
    expect(dashboard.metrics.misses).toBe(1);
    expect(dashboard.deduplicationRate).toBe(0.5);
    expect(dashboard.recentDuplicates).toHaveLength(1);

    const cleanup = await controller.cleanupExpired(
      {
        userId: 'user-admin',
        email: 'admin@nexus.dev',
        organizationId: 'org-fb',
        roles: ['org-admin'],
        permissions: ['settings:write'],
      },
      { ip: '127.0.0.1' }
    );
    expect(cleanup.removedCount).toBe(1);
    expect(recordSecurityEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'IDEMPOTENCY_EXPIRED_CLEANUP',
        outcome: 'allowed',
      })
    );
  });

  it('applies per-organization configurable idempotencyTtlSeconds in IdempotencyInterceptor', async () => {
    const setSpy = vi.fn().mockResolvedValue(undefined);
    const mockStore: InMemoryIdempotencyStore = new InMemoryIdempotencyStore();
    const originalSet = mockStore.set.bind(mockStore);
    mockStore.set = async (record, ttlSeconds): Promise<void> => {
      setSpy(ttlSeconds);
      return originalSet(record, ttlSeconds);
    };

    const service = new IdempotencyService(mockStore, {
      recordSecurityEvent: vi.fn().mockResolvedValue({ id: 'a' }),
    } as unknown as AuditService);

    const orgStore = {
      findOrganizationByIdScoped: vi.fn().mockResolvedValue({
        id: 'org-custom-ttl',
        settings: { idempotencyTtlSeconds: 7200 },
      }),
    } as unknown as OrganizationsStore;

    const reflector = {
      get: vi.fn().mockReturnValue({ required: true }),
    } as unknown as Reflector;

    const interceptor = new IdempotencyInterceptor(reflector, service, orgStore);
    const key = generateIdempotencyKey({
      organizationId: 'org-custom-ttl',
      actionType: 'POST:/api/v1/executions',
      resourceId: 'ttl-1',
    });

    const context = {
      getHandler: (): unknown => ({}),
      switchToHttp: (): unknown => ({
        getRequest: (): unknown => ({
          method: 'POST',
          path: '/api/v1/executions',
          headers: { 'idempotency-key': key },
          body: { ok: true },
          user: { userId: 'u1', email: 'u1@nexus.dev', organizationId: 'org-custom-ttl' },
        }),
      }),
    } as unknown as ExecutionContext;

    const handler: CallHandler = {
      handle: () => of({ executionId: 'e1' }),
    };

    await lastValueFrom(interceptor.intercept(context, handler));
    expect(setSpy).toHaveBeenCalledWith(7200);
  });
});
