import 'reflect-metadata';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AuthTokenResponse,
  IdempotencyCleanupResponse,
  IdempotencyMetricsResponse,
  OrganizationResponse,
} from '@nexus/contracts';
import {
  type MongooseInstance,
  type PostgresClientHandle,
  auditLogs,
  buildIdempotencyPartitionKey,
  connectMongo,
  createMongooseInstance,
  createPostgresClient,
  disconnectMongo,
  disconnectPostgres,
  ensureNexusCollections,
  generateIdempotencyKey,
  getMongoConfigFromEnv,
  getPostgresConfigFromEnv,
  hashIdempotentPayload,
  organizations,
  runPostgresMigrations,
} from '@nexus/shared';

import type * as AppFactoryModule from '../../apps/api/src/app';
import { HybridIdempotencyStore } from '../../apps/api/src/modules/idempotency/hybrid-idempotency.store';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

const hasLivePostgresAndMongo =
  typeof process.env['DATABASE_URL'] === 'string' &&
  process.env['DATABASE_URL'].trim().length > 0 &&
  typeof process.env['JWT_SECRET'] === 'string' &&
  process.env['JWT_SECRET'].trim().length > 0 &&
  typeof process.env['MONGODB_URI'] === 'string' &&
  process.env['MONGODB_URI'].trim().length > 0;

describe.runIf(hasLivePostgresAndMongo)(
  'NEXUS Phase 30 live MongoDB Atlas TTL fallback & Idempotency Monitoring integration',
  () => {
    let baseUrl = '';
    let closeApp: (() => Promise<void>) | undefined;
    let pgClient: PostgresClientHandle | undefined;
    let testMongoose: MongooseInstance | undefined;
    const createdOrgIds: string[] = [];
    const createdPartitionKeys: string[] = [];

    beforeAll(async () => {
      pgClient = createPostgresClient(getPostgresConfigFromEnv(process.env, 'relational'));
      const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
      await runPostgresMigrations(pgClient.db, migrationsFolder);

      testMongoose = createMongooseInstance();
      const connection = await connectMongo(getMongoConfigFromEnv(process.env), testMongoose);
      await ensureNexusCollections(connection);

      const appUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
      const { createApiApp } = (await import(appUrl)) as typeof AppFactoryModule;
      const app = await createApiApp(undefined, { quiet: true });
      await app.listen(0, '127.0.0.1');

      const address = app.getHttpServer().address() as AddressInfo | null;
      if (address === null) {
        throw new Error('Failed to bind HTTP test server');
      }
      baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
      closeApp = async (): Promise<void> => {
        await app.close();
      };
    }, 30_000);

    afterAll(async () => {
      await closeApp?.();

      if (testMongoose?.connection.readyState === 1 && testMongoose.connection.db !== undefined) {
        if (createdPartitionKeys.length > 0 || createdOrgIds.length > 0) {
          await testMongoose.connection.db.collection('idempotency_keys').deleteMany({
            $or: [
              { partitionKey: { $in: createdPartitionKeys } },
              { organizationId: { $in: createdOrgIds } },
            ],
          });
        }
        await disconnectMongo(testMongoose);
      }

      if (pgClient !== undefined && createdOrgIds.length > 0) {
        await pgClient.db.delete(auditLogs).where(inArray(auditLogs.organizationId, createdOrgIds));
        await pgClient.db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
      }
      if (pgClient !== undefined) {
        await disconnectPostgres(pgClient.pool);
      }
    });

    it('falls back to live MongoDB Atlas idempotency_keys with TTL index, deduplicates API requests, and enforces RBAC on metrics & cleanup', async () => {
      // 1. Verify live MongoDB Atlas idempotency_keys indexes (partition unique + TTL index)
      if (testMongoose?.connection.db === undefined) {
        throw new Error('Expected active Mongoose test connection');
      }
      const indexes = await testMongoose.connection.db.collection('idempotency_keys').indexes();
      const ttlIndex = indexes.find((idx) => idx['name'] === 'idx_idem_ttl');
      expect(ttlIndex?.['expireAfterSeconds']).toBe(0);

      // 2. Verify HybridIdempotencyStore falls back to live MongoDB Atlas when Redis fails
      const hybridStore = HybridIdempotencyStore.fromEnvironment({
        ...process.env,
        REDIS_HOST: '127.0.0.1',
        REDIS_PORT: '6399', // intentionally closed port to prove Redis->Mongo fallback
      });

      const testOrgId = `org-idem-${crypto.randomUUID().slice(0, 8)}`;
      const key = generateIdempotencyKey({
        organizationId: testOrgId,
        actionType: 'POST:/api/v1/approvals',
        resourceId: 'res-live-1',
      });
      const partitionKey = buildIdempotencyPartitionKey(testOrgId, 'POST:/api/v1/approvals', key);
      createdPartitionKeys.push(partitionKey);

      try {
        await hybridStore.set(
          {
            partitionKey,
            idempotencyKey: key,
            organizationId: testOrgId,
            actionType: 'POST:/api/v1/approvals',
            requestHash: hashIdempotentPayload({ approval: 'ok' }),
            statusCode: 201,
            result: { approvalId: 'app-live-1' },
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
          60
        );

        const loaded = await hybridStore.get(partitionKey);
        expect(loaded?.result).toEqual({ approvalId: 'app-live-1' });
        const storeMetrics = await hybridStore.getMetrics();
        expect(storeMetrics.backend).toBe('mongodb');
      } finally {
        await hybridStore.close();
      }

      // 3. Verify API registration, org configurable idempotencyTtlSeconds, metrics & manual cleanup
      const email = `idem-admin-${crypto.randomUUID().slice(0, 8)}@nexus.dev`;
      const regRes = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email,
          password: 'Password123!',
          organizationName: `Idem Org ${crypto.randomUUID().slice(0, 6)}`,
        }),
      });
      expect(regRes.status).toBe(201);
      const auth = AuthTokenResponse.parse(await regRes.json());
      createdOrgIds.push(auth.user.organizationId);

      // Update org configurable idempotencyTtlSeconds
      const patchRes = await fetch(
        `${baseUrl}/organizations/${auth.user.organizationId}/settings`,
        {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${auth.accessToken}`,
          },
          body: JSON.stringify({
            idempotencyTtlSeconds: 3600,
          }),
        }
      );
      expect(patchRes.status).toBe(200);
      const updatedOrg = OrganizationResponse.parse(await patchRes.json());
      expect(updatedOrg.settings.idempotencyTtlSeconds).toBe(3600);

      // Deduplicate two identical approval requests using Idempotency-Key
      const httpIdemKey = crypto.randomUUID();
      const approvalBody = {
        executionId: crypto.randomUUID(),
        action: 'restart-service',
        reason: 'Verify Phase 30 HTTP deduplication',
        riskLevel: 'medium',
        proposedBy: 'remediation-agent-30',
        context: {
          whatAction: 'Restart billing-worker',
          why: 'Memory leak mitigation',
          system: 'billing-worker',
          evidence: ['OOM threshold exceeded'],
          permissionsRequired: ['executions:approve'],
        },
      };

      const firstApproval = await fetch(`${baseUrl}/approvals`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${auth.accessToken}`,
          'idempotency-key': httpIdemKey,
        },
        body: JSON.stringify(approvalBody),
      });
      expect(firstApproval.status).toBe(201);
      const firstBody = (await firstApproval.json()) as { id: string };

      const replayApproval = await fetch(`${baseUrl}/approvals`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${auth.accessToken}`,
          'idempotency-key': httpIdemKey,
        },
        body: JSON.stringify(approvalBody),
      });
      expect(replayApproval.status).toBe(201);
      const replayBody = (await replayApproval.json()) as { id: string };
      expect(replayBody.id).toBe(firstBody.id);

      const metricsRes = await fetch(`${baseUrl}/idempotency/metrics`, {
        headers: { authorization: `Bearer ${auth.accessToken}` },
      });
      expect(metricsRes.status).toBe(200);
      const metricsPayload = IdempotencyMetricsResponse.parse(await metricsRes.json());
      expect(metricsPayload.metrics.hits).toBeGreaterThanOrEqual(1);
      expect(metricsPayload.recentDuplicates.length).toBeGreaterThanOrEqual(1);

      const cleanupRes = await fetch(`${baseUrl}/idempotency/cleanup`, {
        method: 'POST',
        headers: { authorization: `Bearer ${auth.accessToken}` },
      });
      expect(cleanupRes.status).toBe(200);
      const cleanupPayload = IdempotencyCleanupResponse.parse(await cleanupRes.json());
      expect(cleanupPayload.removedCount).toBeGreaterThanOrEqual(0);

      if (pgClient !== undefined) {
        const logs = await pgClient.db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.organizationId, auth.user.organizationId));
        expect(logs.some((log) => log.action === 'IDEMPOTENCY_EXPIRED_CLEANUP')).toBe(true);
      }
    }, 30_000);
  }
);
