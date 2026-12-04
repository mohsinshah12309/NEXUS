import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AgentResponse,
  AuthTokenResponse,
  OrganizationInviteCreatedResponse,
  WorkflowResponse,
  WorkflowVersionDiffResponse,
  WorkflowVersionResponse,
} from '@nexus/contracts';
import {
  BUILTIN_TOOL_IDS,
  type PostgresClientHandle,
  createPostgresClient,
  disconnectPostgres,
  getPostgresConfigFromEnv,
  organizations,
  runPostgresMigrations,
  workflowVersions,
} from '@nexus/shared';

import type * as AppFactoryModule from '../../apps/api/src/app';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

const hasLivePostgres =
  typeof process.env['DATABASE_URL'] === 'string' &&
  process.env['DATABASE_URL'].trim().length > 0 &&
  typeof process.env['JWT_SECRET'] === 'string' &&
  process.env['JWT_SECRET'].trim().length > 0;

describe.runIf(hasLivePostgres)(
  'NEXUS API Phase 16 live Workflow Definition, DAG validation & visualization integration',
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

    it('creates DAG workflow, rejects cycles, returns React Flow nodes/edges, enforces RBAC & tenant isolation, and stores v1 snapshot', async () => {
      const suffix = Date.now().toString(36);
      const password = 'Phase16!StrongPassword';

      const adminA = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p16-admin-a-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 16 Org A ${suffix}`,
            }),
          })
        ).json()
      );
      const orgAId = adminA.user.organizationId;
      createdOrgIds.push(orgAId);

      // Register a viewer to verify workflows:write RBAC enforcement
      const viewerEmail = `p16-viewer-${suffix}@nexus.dev`;
      const viewerReg = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: viewerEmail,
              password,
              organizationName: `Phase 16 Viewer Temp ${suffix}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(viewerReg.user.organizationId);

      const invite = OrganizationInviteCreatedResponse.parse(
        await (
          await fetch(`${baseUrl}/organizations/${orgAId}/invites`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${adminA.accessToken}`,
            },
            body: JSON.stringify({ email: viewerEmail, role: 'viewer' }),
          })
        ).json()
      );
      expect(
        (
          await fetch(`${baseUrl}/organizations/invites/accept`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              Authorization: `Bearer ${viewerReg.accessToken}`,
            },
            body: JSON.stringify({ token: invite.inviteToken }),
          })
        ).status
      ).toBe(200);

      const adminB = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p16-admin-b-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 16 Org B ${suffix}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(adminB.user.organizationId);

      const adminHeaders: Record<string, string> = {
        'content-type': 'application/json',
        Authorization: `Bearer ${adminA.accessToken}`,
      };
      const viewerHeaders: Record<string, string> = {
        'content-type': 'application/json',
        Authorization: `Bearer ${viewerReg.accessToken}`,
        'X-Org-Id': orgAId,
      };

      // 1. Create an agent in Org A to bind into workflow steps
      const agentRes = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          name: `Investigator ${suffix}`,
          description: 'Investigates incidents',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.1:8b',
            temperature: 0.1,
            maxTokens: 1024,
          },
          toolPermissions: ['read-logs', 'restart-service'],
          budgetLimit: 25,
        }),
      });
      expect(agentRes.status).toBe(201);
      const agent = AgentResponse.parse(await agentRes.json());

      // 2. Reject circular DAG -> 400
      const cycleRes = await fetch(`${baseUrl}/workflows`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          name: `Cyclic ${suffix}`,
          description: 'Cycle check',
          triggers: [{ type: 'manual', config: {} }],
          steps: [
            {
              stepId: 's1',
              agentId: agent.id,
              dependsOn: ['s2'],
              timeout: '30s',
            },
            {
              stepId: 's2',
              agentId: agent.id,
              dependsOn: ['s1'],
              timeout: '30s',
            },
          ],
        }),
      });
      expect(cycleRes.status).toBe(400);

      // 3. Viewer lacks workflows:write -> 403
      const validPayload = {
        name: `Incident Response ${suffix}`,
        description: 'Triage then parallel diagnostics and recovery',
        triggers: [{ type: 'webhook', config: { source: 'alertmanager' } }],
        steps: [
          {
            stepId: 'triage',
            agentId: agent.id,
            toolId: BUILTIN_TOOL_IDS['read-deployments'],
            inputMapping: { incident: 'trigger.body' },
            outputMapping: { service: 'state.service' },
            dependsOn: [],
            timeout: '30s',
          },
          {
            stepId: 'logs',
            agentId: agent.id,
            toolId: BUILTIN_TOOL_IDS['read-logs'],
            dependsOn: ['triage'],
            timeout: '45s',
          },
          {
            stepId: 'remediate',
            agentId: agent.id,
            toolId: BUILTIN_TOOL_IDS['restart-service'],
            dependsOn: ['logs'],
            timeout: '60s',
            compensationAction: 'rollback-deployment',
          },
        ],
      };

      expect(
        (
          await fetch(`${baseUrl}/workflows`, {
            method: 'POST',
            headers: viewerHeaders,
            body: JSON.stringify(validPayload),
          })
        ).status
      ).toBe(403);

      // 4. Create valid workflow -> 201 with React Flow visualization
      const createRes = await fetch(`${baseUrl}/workflows`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify(validPayload),
      });
      expect(createRes.status).toBe(201);
      const created = WorkflowResponse.parse(await createRes.json());
      expect(created.version).toBe(1);
      expect(created.activeVersionId).toBeDefined();
      expect(created.visualization?.nodes).toHaveLength(3);
      expect(created.visualization?.edges).toHaveLength(2);
      expect(created.visualization?.topologicalOrder).toEqual(['triage', 'logs', 'remediate']);

      // 5. GET /workflows & GET /workflows/:id (viewer allowed to read, Org B isolated -> 404)
      const listRes = await fetch(`${baseUrl}/workflows?search=incident`, {
        headers: viewerHeaders,
      });
      expect(listRes.status).toBe(200);
      const list = WorkflowResponse.array().parse(await listRes.json());
      expect(list.map((w) => w.id)).toEqual([created.id]);

      const getRes = await fetch(`${baseUrl}/workflows/${created.id}`, {
        headers: viewerHeaders,
      });
      expect(getRes.status).toBe(200);
      expect(WorkflowResponse.parse(await getRes.json()).visualization?.nodes).toHaveLength(3);

      expect(
        (
          await fetch(`${baseUrl}/workflows/${created.id}`, {
            headers: { Authorization: `Bearer ${adminB.accessToken}` },
          })
        ).status
      ).toBe(404);

      if (pgClient !== undefined) {
        const vRows = await pgClient.db
          .select()
          .from(workflowVersions)
          .where(eq(workflowVersions.workflowId, created.id));
        expect(vRows).toHaveLength(1);
        expect(vRows[0]?.versionNumber).toBe(1);
      }

      // 6. Phase 17: Edit creates immutable v2 without mutating v1
      const v1Id = created.activeVersionId;
      if (v1Id === undefined) {
        throw new Error('Expected initial activeVersionId');
      }

      const patchRes = await fetch(`${baseUrl}/workflows/${created.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({
          description: 'Updated investigation workflow with Slack alert',
          triggers: [
            { type: 'webhook', config: { source: 'alertmanager' } },
            { type: 'schedule', config: { cron: '*/15 * * * *' } },
          ],
          steps: [
            {
              stepId: 'triage',
              agentId: agent.id,
              toolId: BUILTIN_TOOL_IDS['read-deployments'],
              dependsOn: [],
              timeout: '20s',
            },
            {
              stepId: 'logs',
              agentId: agent.id,
              toolId: BUILTIN_TOOL_IDS['read-logs'],
              dependsOn: ['triage'],
              timeout: '45s',
            },
            {
              stepId: 'remediate',
              agentId: agent.id,
              toolId: BUILTIN_TOOL_IDS['restart-service'],
              dependsOn: ['logs'],
              timeout: '60s',
              compensationAction: 'rollback-deployment',
            },
            {
              stepId: 'notify',
              agentId: agent.id,
              toolId: BUILTIN_TOOL_IDS['send-notification'],
              dependsOn: ['remediate'],
              timeout: '15s',
            },
          ],
        }),
      });
      expect(patchRes.status).toBe(200);
      const edited = WorkflowResponse.parse(await patchRes.json());
      expect(edited.version).toBe(2);
      const v2Id = edited.activeVersionId;
      if (v2Id === undefined) {
        throw new Error('Expected v2 activeVersionId');
      }
      expect(v2Id).not.toBe(v1Id);

      // v1 snapshot remains completely unchanged
      const v1GetRes = await fetch(`${baseUrl}/workflows/${created.id}/versions/${v1Id}`, {
        headers: viewerHeaders,
      });
      expect(v1GetRes.status).toBe(200);
      const v1Snap = WorkflowVersionResponse.parse(await v1GetRes.json());
      expect(v1Snap.versionNumber).toBe(1);
      expect(v1Snap.steps).toHaveLength(3);
      expect(v1Snap.description).toBe('Triage then parallel diagnostics and recovery');
      expect(v1Snap.isActive).toBe(false);

      // 7. Version comparison diff between v1 and v2
      const diffRes = await fetch(`${baseUrl}/workflows/${created.id}/versions/diff?from=1&to=2`, {
        headers: viewerHeaders,
      });
      expect(diffRes.status).toBe(200);
      const diff = WorkflowVersionDiffResponse.parse(await diffRes.json());
      expect(diff.changed).toBe(true);
      expect(diff.metadata.descriptionChanged).toBe(true);
      expect(diff.steps.added.map((s) => s.stepId)).toEqual(['notify']);
      expect(diff.steps.modified.some((m) => m.stepId === 'triage')).toBe(true);
      expect(diff.triggers.added).toHaveLength(1);

      // 8. Promote v2 creates immutable v3 snapshot and marks workflow active
      const promoteRes = await fetch(
        `${baseUrl}/workflows/${created.id}/versions/${v2Id}/promote`,
        {
          method: 'POST',
          headers: adminHeaders,
        }
      );
      expect(promoteRes.status).toBe(200);
      const promoted = WorkflowResponse.parse(await promoteRes.json());
      expect(promoted.version).toBe(3);
      expect(promoted.status).toBe('active');
      expect(promoted.activeVersionId).not.toBe(v2Id);

      // 9. Rollback to v1 creates immutable v4 restoring v1 steps without mutating v1..v3
      const rollbackRes = await fetch(`${baseUrl}/workflows/${created.id}/rollback`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ targetVersionId: v1Id }),
      });
      expect(rollbackRes.status).toBe(200);
      const rolledBack = WorkflowResponse.parse(await rollbackRes.json());
      expect(rolledBack.version).toBe(4);
      expect(rolledBack.steps).toHaveLength(3);
      expect(rolledBack.description).toBe('Triage then parallel diagnostics and recovery');

      const versionsListRes = await fetch(`${baseUrl}/workflows/${created.id}/versions`, {
        headers: viewerHeaders,
      });
      expect(versionsListRes.status).toBe(200);
      const allVersions = WorkflowVersionResponse.array().parse(await versionsListRes.json());
      expect(allVersions.map((v) => v.versionNumber)).toEqual([4, 3, 2, 1]);

      // 10. Executions reference immutable workflowVersionId (even historical v1 works; cross-org/unknown rejected)
      const execV1Res = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ workflowVersionId: v1Id, input: { source: 'replay-test' } }),
      });
      expect(execV1Res.status).toBe(201);

      const badExecRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${adminB.accessToken}`,
        },
        body: JSON.stringify({ workflowVersionId: v1Id }),
      });
      expect(badExecRes.status).toBe(404);
    }, 60_000);
  }
);
