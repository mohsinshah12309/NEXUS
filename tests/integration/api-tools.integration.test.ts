import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AuthTokenResponse,
  OrganizationInviteCreatedResponse,
  ToolResponse,
  ToolTestResponse,
} from '@nexus/contracts';
import {
  BUILTIN_TOOL_NAMES,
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
  'NEXUS API Phase 15 live Tool Registry, schema validation & dry-run integration',
  () => {
    let baseUrl = '';
    let closeApp: (() => Promise<void>) | undefined;
    let pgClient: PostgresClientHandle | undefined;
    const createdOrgIds: string[] = [];

    beforeAll(async () => {
      const pgConfig = getPostgresConfigFromEnv(process.env, 'relational');
      pgClient = createPostgresClient(pgConfig);
      const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
      await runPostgresMigrations(pgClient.db, migrationsFolder);

      const appUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
      const { createApiApp } = (await import(appUrl)) as typeof AppFactoryModule;

      const app = await createApiApp({ CORS_ORIGINS: undefined }, { quiet: true });
      await app.listen(0, '127.0.0.1');
      const server = app.getHttpServer() as { address(): AddressInfo };
      baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
      closeApp = async (): Promise<void> => {
        await app.close();
      };
    });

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

    it('enforces admin-only POST /tools, lists built-in & custom tools with risk levels, isolates orgs, and validates dry-run schemas', async () => {
      const suffix = Date.now().toString(36);
      const password = 'Phase15!StrongPassword';

      const adminA = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p15-admin-a-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 15 Org A ${suffix}`,
            }),
          })
        ).json()
      );
      const orgAId = adminA.user.organizationId;
      createdOrgIds.push(orgAId);

      const devEmail = `p15-dev-a-${suffix}@nexus.dev`;
      const devReg = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: devEmail,
              password,
              organizationName: `Phase 15 Dev Temp ${suffix}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(devReg.user.organizationId);

      const invite = OrganizationInviteCreatedResponse.parse(
        await (
          await fetch(`${baseUrl}/organizations/${orgAId}/invites`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${adminA.accessToken}`,
            },
            body: JSON.stringify({ email: devEmail, role: 'developer' }),
          })
        ).json()
      );

      const acceptRes = await fetch(`${baseUrl}/organizations/invites/accept`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${devReg.accessToken}`,
        },
        body: JSON.stringify({ token: invite.inviteToken }),
      });
      expect(acceptRes.status).toBe(200);

      const adminB = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p15-admin-b-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 15 Org B ${suffix}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(adminB.user.organizationId);

      const adminHeaders: Record<string, string> = {
        'content-type': 'application/json',
        Authorization: `Bearer ${adminA.accessToken}`,
      };
      const devHeaders: Record<string, string> = {
        'content-type': 'application/json',
        Authorization: `Bearer ${devReg.accessToken}`,
        'X-Org-Id': orgAId,
      };

      // 1. GET /tools returns all 6 built-in tools
      const listRes = await fetch(`${baseUrl}/tools`, { headers: devHeaders });
      expect(listRes.status).toBe(200);
      const listTools = ToolResponse.array().parse(await listRes.json());
      for (const name of BUILTIN_TOOL_NAMES) {
        expect(listTools.some((t) => t.name === name)).toBe(true);
      }

      // 2. Non-admin (developer) blocked from POST /tools -> 403
      const customPayload = {
        name: `delete-bucket-${suffix}`,
        description: 'Irreversibly delete diagnostic bucket',
        category: 'file',
        provider: 'http',
        riskLevel: 'high',
        isIrreversible: true,
        endpoint: 'https://storage.ops.example.com/buckets/delete',
        inputSchema: {
          type: 'object',
          required: ['bucket'],
          additionalProperties: false,
          properties: {
            bucket: { type: 'string', minLength: 3 },
          },
        },
        outputSchema: {
          type: 'object',
          required: ['deleted', 'bucket'],
          additionalProperties: false,
          properties: {
            deleted: { type: 'boolean' },
            bucket: { type: 'string' },
          },
        },
        examples: [
          {
            description: 'Delete stale staging bucket',
            input: { bucket: 'staging-dumps' },
            output: { deleted: true, bucket: 'staging-dumps' },
          },
        ],
      };

      const devPostRes = await fetch(`${baseUrl}/tools`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify(customPayload),
      });
      expect(devPostRes.status).toBe(403);

      // 3. Admin registers custom irreversible tool -> 201
      const adminPostRes = await fetch(`${baseUrl}/tools`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify(customPayload),
      });
      expect(adminPostRes.status).toBe(201);
      const customTool = ToolResponse.parse(await adminPostRes.json());
      expect(customTool.requiresDoubleApproval).toBe(true);
      expect(customTool.requiredApprovals).toBe(2);

      // 4. GET /tools/:id returns schema + examples; Org B cannot read Org A custom tool
      const getCustomRes = await fetch(`${baseUrl}/tools/${customTool.id}`, {
        headers: devHeaders,
      });
      expect(getCustomRes.status).toBe(200);
      expect(ToolResponse.parse(await getCustomRes.json()).examples).toHaveLength(1);

      const crossOrgGetRes = await fetch(`${baseUrl}/tools/${customTool.id}`, {
        headers: { Authorization: `Bearer ${adminB.accessToken}` },
      });
      expect(crossOrgGetRes.status).toBe(404);

      // 5. POST /tools/:id/test validates inputSchema (400), outputSchema (422), and reports double approval
      const badInputRes = await fetch(`${baseUrl}/tools/${customTool.id}/test`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ input: { bucket: 'x' } }),
      });
      expect(badInputRes.status).toBe(400);

      const badOutputRes = await fetch(`${baseUrl}/tools/${customTool.id}/test`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          input: { bucket: 'staging-dumps' },
          simulatedOutput: { deleted: 'invalid-bool', bucket: 'staging-dumps' },
        }),
      });
      expect(badOutputRes.status).toBe(422);

      const dryRunBuiltInRes = await fetch(`${baseUrl}/tools/read-logs/test`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ input: { service: 'auth-api', level: 'error', limit: 10 } }),
      });
      expect(dryRunBuiltInRes.status).toBe(200);
      const dryRunBuiltIn = ToolTestResponse.parse(await dryRunBuiltInRes.json());
      expect(dryRunBuiltIn.inputValid).toBe(true);
      expect(dryRunBuiltIn.outputValid).toBe(true);
      expect(dryRunBuiltIn.policyDecision.allowed).toBe(true);

      const dryRunIrrevRes = await fetch(`${baseUrl}/tools/${customTool.id}/test`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          input: { bucket: 'staging-dumps' },
          approvalsGranted: 1,
        }),
      });
      expect(dryRunIrrevRes.status).toBe(200);
      const dryRunIrrev = ToolTestResponse.parse(await dryRunIrrevRes.json());
      expect(dryRunIrrev.requiresDoubleApproval).toBe(true);
      expect(dryRunIrrev.requiredApprovals).toBe(2);
      expect(dryRunIrrev.policyDecision.allowed).toBe(false);
    }, 60_000);
  }
);
