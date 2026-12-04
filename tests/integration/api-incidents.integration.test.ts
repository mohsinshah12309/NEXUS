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
  CreateIncidentResponse,
  IncidentResponse,
  OrganizationResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  createPostgresClient,
  disconnectPostgres,
  getPostgresConfigFromEnv,
  organizations,
  runPostgresMigrations,
} from '@nexus/shared';

import type * as AppFactoryModule from '../../apps/api/src/app';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

const hasLivePostgres =
  typeof process.env['DATABASE_URL'] === 'string' &&
  process.env['DATABASE_URL'].trim().length > 0 &&
  typeof process.env['JWT_SECRET'] === 'string' &&
  process.env['JWT_SECRET'].trim().length > 0;

describe.runIf(hasLivePostgres)(
  'NEXUS API Phase 20 live Incident Intake & Webhook Signature integration',
  () => {
    let baseUrl = '';
    let closeApp: (() => Promise<void>) | undefined;
    let pgClient: PostgresClientHandle | undefined;
    const createdOrgIds: string[] = [];

    beforeAll(async () => {
      pgClient = createPostgresClient(getPostgresConfigFromEnv(process.env, 'relational'));
      const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
      await runPostgresMigrations(pgClient.db, migrationsFolder);

      const appModuleUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
      const appModule = (await import(appModuleUrl)) as typeof AppFactoryModule;
      const app = await appModule.createApiApp(undefined, { quiet: true });
      await app.listen(0, '127.0.0.1');

      const address = app.getHttpServer().address() as AddressInfo | null;
      if (address === null) {
        throw new Error('Failed to bind HTTP test server');
      }
      baseUrl = `http://127.0.0.1:${address.port}`;
      closeApp = async (): Promise<void> => {
        await app.close();
      };
    }, 60_000);

    afterAll(async () => {
      if (closeApp !== undefined) {
        await closeApp();
      }
      if (pgClient !== undefined) {
        if (createdOrgIds.length > 0) {
          await pgClient.db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
        }
        await disconnectPostgres(pgClient.pool);
      }
    });

    it('creates, filters, deduplicates incidents and enforces HMAC-SHA256 webhook verification', async () => {
      const nonce = crypto.randomUUID().slice(0, 8);
      const registerRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `inc-admin-${nonce}@nexus.dev`,
          password: 'StrongPassword123!',
          organizationName: `Incident Org ${nonce}`,
        }),
      });
      expect(registerRes.status).toBe(201);
      const auth = AuthTokenResponse.parse(await registerRes.json());
      createdOrgIds.push(auth.user.organizationId);

      const webhookSecret = `whsec-${crypto.randomUUID()}`;
      const settingsRes = await fetch(
        `${baseUrl}/api/v1/organizations/${auth.user.organizationId}/settings`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${auth.accessToken}`,
          },
          body: JSON.stringify({ webhookSecret }),
        }
      );
      expect(settingsRes.status).toBe(200);
      OrganizationResponse.parse(await settingsRes.json());

      // Second org for tenant isolation assertion
      const org2Res = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `inc-other-${nonce}@nexus.dev`,
          password: 'StrongPassword123!',
          organizationName: `Other Incident Org ${nonce}`,
        }),
      });
      expect(org2Res.status).toBe(201);
      const auth2 = AuthTokenResponse.parse(await org2Res.json());
      createdOrgIds.push(auth2.user.organizationId);

      // 1. Create manual incident with autoApprove=true (honest Temporal trigger or temporal_unavailable)
      const createRes = await fetch(`${baseUrl}/api/v1/incidents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.accessToken}`,
        },
        body: JSON.stringify({
          title: `API 500 Surge ${nonce}`,
          description: 'Orders endpoint returning 500 Internal Server Error',
          severity: 'high',
          affectedServices: ['orders-api', 'postgres-orders'],
          source: 'manual',
          autoApprove: true,
        }),
      });
      expect(createRes.status).toBe(201);
      const created = CreateIncidentResponse.parse(await createRes.json());
      expect(created.deduplicated).toBe(false);
      expect(created.executionId).not.toBeNull();
      expect(['triggered', 'temporal_unavailable']).toContain(created.workflowTriggerStatus);

      // 2. Duplicate manual alert deduplicates via fingerprint
      const dupRes = await fetch(`${baseUrl}/api/v1/incidents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.accessToken}`,
        },
        body: JSON.stringify({
          title: `API 500 Surge ${nonce}`,
          description: 'Repeated alert frame',
          severity: 'high',
          affectedServices: ['postgres-orders', 'orders-api'],
          source: 'manual',
          autoApprove: true,
        }),
      });
      expect(dupRes.status).toBe(201);
      const duplicated = CreateIncidentResponse.parse(await dupRes.json());
      expect(duplicated.deduplicated).toBe(true);
      expect(duplicated.id).toBe(created.id);

      // 3. List & Get with cross-tenant isolation check
      const listRes = await fetch(`${baseUrl}/api/v1/incidents?severity=high`, {
        headers: { Authorization: `Bearer ${auth.accessToken}` },
      });
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as {
        readonly organizationId: string;
        readonly items: readonly unknown[];
      };
      expect(listBody.organizationId).toBe(auth.user.organizationId);
      expect(listBody.items).toHaveLength(1);

      const getRes = await fetch(`${baseUrl}/api/v1/incidents/${created.id}`, {
        headers: { Authorization: `Bearer ${auth.accessToken}` },
      });
      expect(getRes.status).toBe(200);
      const fetched = IncidentResponse.parse(await getRes.json());
      expect(fetched.execution?.executionId).toBe(created.executionId);

      const crossTenantRes = await fetch(`${baseUrl}/api/v1/incidents/${created.id}`, {
        headers: { Authorization: `Bearer ${auth2.accessToken}` },
      });
      expect(crossTenantRes.status).toBe(404);

      // 4. Signed webhook ingestion succeeds, tampered payload fails with 401
      const webhookBody = JSON.stringify({
        organizationId: auth.user.organizationId,
        title: `Queue Backlog Critical ${nonce}`,
        description: 'Dead-letter queue exceeds threshold',
        severity: 'critical',
        affectedServices: ['worker-queue'],
        eventId: `evt-${nonce}`,
        autoApprove: false,
      });
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = `sha256=${crypto
        .createHmac('sha256', webhookSecret)
        .update(`${timestamp}.${webhookBody}`)
        .digest('hex')}`;

      const tamperedRes = await fetch(`${baseUrl}/api/v1/webhooks/incidents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-nexus-timestamp': timestamp,
          'x-nexus-signature': signature,
        },
        body: webhookBody.replace('critical', 'low'),
      });
      expect(tamperedRes.status).toBe(401);

      const webhookRes = await fetch(`${baseUrl}/api/v1/webhooks/incidents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-nexus-timestamp': timestamp,
          'x-nexus-signature': signature,
        },
        body: webhookBody,
      });
      expect(webhookRes.status).toBe(201);
      const webhookIncident = CreateIncidentResponse.parse(await webhookRes.json());
      expect(webhookIncident.source).toBe('webhook');
      expect(webhookIncident.deduplicated).toBe(false);

      if (pgClient === undefined) {
        throw new Error('Expected live PostgreSQL client handle');
      }
      const dbRows = await pgClient.db
        .select()
        .from(organizations)
        .where(eq(organizations.id, auth.user.organizationId));
      expect(dbRows).toHaveLength(1);
    }, 60_000);
  }
);
