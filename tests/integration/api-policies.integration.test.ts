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
  OrganizationInviteCreatedResponse,
  OrganizationPolicyResponse,
  PolicyEvaluationResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  auditLogs,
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
  'NEXUS API Phase 28 live Policy-as-Code versioning & audit integration',
  () => {
    let baseUrl = '';
    let closeApp: (() => Promise<void>) | undefined;
    let pgClient: PostgresClientHandle | undefined;
    const createdOrgIds: string[] = [];

    beforeAll(async () => {
      pgClient = createPostgresClient(getPostgresConfigFromEnv(process.env, 'relational'));
      const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
      await runPostgresMigrations(pgClient.db, migrationsFolder);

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
    }, 60_000);

    afterAll(async () => {
      if (closeApp !== undefined) {
        await closeApp();
      }
      if (pgClient !== undefined) {
        if (createdOrgIds.length > 0) {
          await pgClient.db
            .delete(organizations)
            .where(inArray(organizations.id, createdOrgIds))
            .catch(() => undefined);
        }
        await disconnectPostgres(pgClient.pool);
      }
    });

    it('creates versioned org policy as admin, blocks non-admin policy writes, and evaluates < 50ms', async () => {
      const nonce = crypto.randomUUID().slice(0, 8);
      const password = 'Phase28!StrongPassword';

      const admin = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: `p28-admin-${nonce}@nexus.dev`,
              password,
              organizationName: `Phase 28 Org ${nonce}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(admin.user.organizationId);

      // Developer lacks settings:write -> 403 on policy mutation
      const devInvite = OrganizationInviteCreatedResponse.parse(
        await (
          await fetch(`${baseUrl}/organizations/${admin.user.organizationId}/invites`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${admin.accessToken}`,
            },
            body: JSON.stringify({ email: `p28-dev-${nonce}@nexus.dev`, role: 'developer' }),
          })
        ).json()
      );
      const dev = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: `p28-dev-${nonce}@nexus.dev`,
              password,
              organizationId: admin.user.organizationId,
            }),
          })
        ).json()
      );
      await fetch(`${baseUrl}/organizations/invites/accept`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dev.accessToken}`,
        },
        body: JSON.stringify({ token: devInvite.inviteToken }),
      });

      const forbiddenRes = await fetch(`${baseUrl}/policies`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dev.accessToken}`,
        },
        body: JSON.stringify({
          name: 'custom-scale',
          description: 'Unauthorized attempt',
          adminApproved: true,
          rules: [
            {
              id: 'r1',
              name: 'Scale Staging',
              description: 'Allow staging scaling',
              effect: 'allow',
              priority: 200,
              condition: { action: 'scale-resource', environment: 'staging' },
            },
          ],
        }),
      });
      expect(forbiddenRes.status).toBe(403);

      const createV1 = await fetch(`${baseUrl}/policies`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.accessToken}`,
        },
        body: JSON.stringify({
          name: 'custom-scale',
          description: 'v1 staging scaling',
          adminApproved: true,
          rules: [
            {
              id: 'r1',
              name: 'Scale Staging',
              description: 'Allow staging scaling',
              effect: 'allow',
              priority: 200,
              condition: { action: 'scale-resource', environment: 'staging' },
            },
          ],
        }),
      });
      expect(createV1.status).toBe(201);
      const policyV1 = OrganizationPolicyResponse.parse(await createV1.json());
      expect(policyV1.version).toBe(1);

      const evalAllow = await fetch(`${baseUrl}/policies/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.accessToken}`,
        },
        body: JSON.stringify({
          agentId: 'agent-eval-1',
          action: 'scale-resource',
          resource: 'deployment/worker',
          riskLevel: 'low',
          environment: 'staging',
        }),
      });
      expect(evalAllow.status).toBe(200);
      const allowBody = PolicyEvaluationResponse.parse(await evalAllow.json());
      expect(allowBody.allowed).toBe(true);
      expect(allowBody.evaluationDurationMs).toBeLessThan(50);

      const evalDenyProd = await fetch(`${baseUrl}/policies/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.accessToken}`,
        },
        body: JSON.stringify({
          agentId: 'agent-eval-1',
          action: 'delete-cluster',
          resource: 'rds/production-primary',
          riskLevel: 'high',
          environment: 'production',
        }),
      });
      expect(evalDenyProd.status).toBe(200);
      const denyBody = PolicyEvaluationResponse.parse(await evalDenyProd.json());
      expect(denyBody.allowed).toBe(false);
      expect(denyBody.requiresApproval).toBe(false);

      if (pgClient === undefined) {
        throw new Error('Expected live Postgres handle');
      }
      const logs = await pgClient.db
        .select({ action: auditLogs.action })
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, admin.user.organizationId));
      const actions = logs.map((entry) => entry.action);
      expect(actions).toContain('POLICY_VERSION_CREATED');
      expect(actions).toContain('POLICY_EVALUATION_DENIED');
    }, 60_000);
  }
);
