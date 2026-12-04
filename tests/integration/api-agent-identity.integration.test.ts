import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AgentCredentialCreatedResponse,
  AgentResponse,
  AgentToolCheckResponse,
  AgentToolPermissionResponse,
  AuditLogResponse,
  AuthTokenResponse,
  WorkflowResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  agentCredentials,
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
  'NEXUS API Phase 13 live agent identity & permissions integration',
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

    it('should issue expiring agent credentials, block execution without executions:write, isolate tool access, and block impersonation/admin inheritance', async () => {
      const suffix = Date.now().toString(36);
      const password = 'Phase13!StrongPassword';

      // 1. Register Org A admin and Org B admin
      const adminA = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p13-admin-a-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 13 Org A ${suffix}`,
            }),
          })
        ).json()
      );
      const orgAId = adminA.user.organizationId;
      createdOrgIds.push(orgAId);

      const adminB = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p13-admin-b-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 13 Org B ${suffix}`,
            }),
          })
        ).json()
      );
      const orgBId = adminB.user.organizationId;
      createdOrgIds.push(orgBId);

      // 2. Create two agents in Org A with disjoint tool permissions
      const createAgentARes = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminA.accessToken}`,
        },
        body: JSON.stringify({
          name: `Triage Agent ${suffix}`,
          description: 'Least-privilege triage identity',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.1:8b',
            temperature: 0.1,
            maxTokens: 1024,
          },
          toolPermissions: ['read-logs'],
          budgetLimit: 15,
        }),
      });
      expect(createAgentARes.status).toBe(201);
      const agentA = AgentResponse.parse(await createAgentARes.json());

      const agentB = AgentResponse.parse(
        await (
          await fetch(`${baseUrl}/agents`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${adminA.accessToken}`,
            },
            body: JSON.stringify({
              name: `Remediation Agent ${suffix}`,
              description: 'Separate identity',
              modelConfig: {
                provider: 'ollama',
                model: 'llama3.1:8b',
                temperature: 0.1,
                maxTokens: 1024,
              },
              toolPermissions: ['restart-service'],
              budgetLimit: 20,
            }),
          })
        ).json()
      );

      // 3. Reject admin/privilege inheritance when issuing agent credentials
      const escalatedCredRes = await fetch(`${baseUrl}/agents/${agentA.id}/credentials`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminA.accessToken}`,
        },
        body: JSON.stringify({ scopes: ['settings:write'] }),
      });
      expect(escalatedCredRes.status).toBe(403);

      // 4. Issue credential WITHOUT executions:write (1 hour default TTL = 3600s)
      const readOnlyCredRes = await fetch(`${baseUrl}/agents/${agentA.id}/credentials`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminA.accessToken}`,
        },
        body: JSON.stringify({ scopes: ['executions:read'] }),
      });
      expect(readOnlyCredRes.status).toBe(201);
      const readOnlyCred = AgentCredentialCreatedResponse.parse(await readOnlyCredRes.json());
      expect(readOnlyCred.expiresIn).toBe(3600);

      const workflowRes = await fetch(`${baseUrl}/workflows`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminA.accessToken}`,
        },
        body: JSON.stringify({
          name: `Identity Test Flow ${suffix}`,
          description: 'Valid workflow version for execution identity checks',
          triggers: [{ type: 'manual', config: {} }],
          steps: [
            {
              stepId: 'triage',
              agentId: agentA.id,
              timeout: '30s',
            },
          ],
        }),
      });
      expect(workflowRes.status).toBe(201);
      const workflow = WorkflowResponse.parse(await workflowRes.json());
      const workflowVersionId = workflow.activeVersionId;
      if (workflowVersionId === undefined) {
        throw new Error('Expected activeVersionId on created workflow');
      }
      // Acceptance Criterion: Agent without executions:write cannot create executions
      const deniedExecRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${readOnlyCred.token}`,
        },
        body: JSON.stringify({ workflowVersionId }),
      });
      expect(deniedExecRes.status).toBe(403);

      // Verify permission failure recorded in audit logs
      const auditRes = await fetch(`${baseUrl}/users/audit-logs`, {
        headers: { Authorization: `Bearer ${adminA.accessToken}` },
      });
      expect(auditRes.status).toBe(200);
      const auditEntries = AuditLogResponse.array().parse(await auditRes.json());
      expect(
        auditEntries.some(
          (e) =>
            e.actorEmail === `agent:${agentA.id}` &&
            e.outcome === 'denied' &&
            e.requiredPermission === 'executions:write'
        )
      ).toBe(true);

      // 5. Issue credential WITH executions:write and verify execution creation + OTel trace span
      const writeCred = AgentCredentialCreatedResponse.parse(
        await (
          await fetch(`${baseUrl}/agents/${agentA.id}/credentials`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${adminA.accessToken}`,
            },
            body: JSON.stringify({ scopes: ['executions:write'] }),
          })
        ).json()
      );

      const execRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${writeCred.token}`,
        },
        body: JSON.stringify({ workflowVersionId }),
      });
      expect(execRes.status).toBe(201);
      const execJson = (await execRes.json()) as {
        readonly agentId?: string;
        readonly traceSpanId: string;
      };
      expect(execJson.agentId).toBe(agentA.id);
      expect(execJson.traceSpanId.length).toBeGreaterThan(0);

      // Agent A cannot impersonate Agent B when starting execution
      expect(
        (
          await fetch(`${baseUrl}/executions`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${writeCred.token}`,
            },
            body: JSON.stringify({ workflowVersionId, agentId: agentB.id }),
          })
        ).status
      ).toBe(403);

      // 6. Tool access boundaries + OpenTelemetry span + update tool permissions
      const allowedToolRes = await fetch(`${baseUrl}/agents/${agentA.id}/tools/check`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${writeCred.token}`,
        },
        body: JSON.stringify({ toolName: 'read-logs' }),
      });
      expect(allowedToolRes.status).toBe(200);
      expect(AgentToolCheckResponse.parse(await allowedToolRes.json()).allowed).toBe(true);

      // Disallowed tool & impersonating Agent B both rejected with 403
      expect(
        (
          await fetch(`${baseUrl}/agents/${agentA.id}/tools/check`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${writeCred.token}`,
            },
            body: JSON.stringify({ toolName: 'restart-service' }),
          })
        ).status
      ).toBe(403);

      expect(
        (
          await fetch(`${baseUrl}/agents/${agentB.id}/tools/check`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${writeCred.token}`,
            },
            body: JSON.stringify({ toolName: 'restart-service' }),
          })
        ).status
      ).toBe(403);

      const updateToolsRes = await fetch(`${baseUrl}/agents/${agentA.id}/tool-permissions`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminA.accessToken}`,
        },
        body: JSON.stringify({ toolPermissions: ['read-logs', 'read-runbooks'] }),
      });
      expect(updateToolsRes.status).toBe(200);
      expect(
        AgentToolPermissionResponse.array()
          .parse(await updateToolsRes.json())
          .map((t) => t.toolName)
      ).toEqual(['read-logs', 'read-runbooks']);

      // 7. Acceptance Criterion: Agent credentials expire (and can be revoked)
      if (pgClient === undefined) {
        throw new Error('Expected live PostgreSQL client');
      }
      await pgClient.db
        .update(agentCredentials)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(agentCredentials.id, writeCred.id));

      const expiredExecRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${writeCred.token}`,
        },
        body: JSON.stringify({ workflowVersionId }),
      });
      expect(expiredExecRes.status).toBe(401);

      // Cross-tenant isolation: Org B admin cannot access Org A agent
      expect(
        (
          await fetch(`${baseUrl}/agents/${agentA.id}`, {
            headers: { Authorization: `Bearer ${adminB.accessToken}` },
          })
        ).status
      ).toBe(404);
    }, 45_000);
  }
);
