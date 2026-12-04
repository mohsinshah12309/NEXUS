import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AgentDetailsResponse,
  AgentReleaseResponse,
  AgentResponse,
  AgentVersionDiffResponse,
  AuthTokenResponse,
  CanaryDeploymentResponse,
  CanaryEvaluationResponse,
  CanaryRouteResponse,
  OrganizationInviteCreatedResponse,
  PaginatedAgentsResponse,
  RollbackAgentResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  agentVersions,
  agents,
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
  'NEXUS API Phase 14 live Agent CRUD, pagination, readiness & gated promotion integration',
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

    it('should execute full Agent CRUD lifecycle, unique name validation, draft-only PATCH, evaluation gates, approver-only prod promotion, and soft delete against live Postgres', async () => {
      const suffix = Date.now().toString(36);
      const password = 'Phase14!StrongPassword';

      // 1. Register Org A admin, Org A developer (via invite), and Org B admin
      const adminA = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p14-admin-a-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 14 Org A ${suffix}`,
            }),
          })
        ).json()
      );
      const orgAId = adminA.user.organizationId;
      createdOrgIds.push(orgAId);

      const devEmail = `p14-dev-a-${suffix}@nexus.dev`;
      const devReg = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: devEmail,
              password,
              organizationName: `Phase 14 Dev Temp ${suffix}`,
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
              email: `p14-admin-b-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 14 Org B ${suffix}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(adminB.user.organizationId);

      // 2. Developer creates two draft agents in Org A
      const devHeaders: Record<string, string> = {
        'content-type': 'application/json',
        Authorization: `Bearer ${devReg.accessToken}`,
        'X-Org-Id': orgAId,
      };
      const adminAHeaders: Record<string, string> = {
        'content-type': 'application/json',
        Authorization: `Bearer ${adminA.accessToken}`,
      };

      const create1Res = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          name: `Support Triager ${suffix}`,
          description: 'Triages support queue',
          prompt: 'Summarize incoming tickets clearly.',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.1:8b',
            temperature: 0.1,
            maxTokens: 1024,
          },
          toolPermissions: ['read-tickets', 'search-kb'],
          budgetLimit: 15,
        }),
      });
      expect(create1Res.status).toBe(201);
      const agent1 = AgentResponse.parse(await create1Res.json());
      expect(agent1.status).toBe('draft');
      expect(agent1.readinessScorecard?.status).toBe('not_ready');
      expect(agent1.prompt).toBe('Summarize incoming tickets clearly.');

      // Duplicate name in same org -> 409 Conflict
      const dupRes = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          name: `Support Triager ${suffix}`,
          description: 'Duplicate name attempt',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.1:8b',
            temperature: 0.1,
            maxTokens: 1024,
          },
          toolPermissions: [],
          budgetLimit: 10,
        }),
      });
      expect(dupRes.status).toBe(409);

      const create2Res = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          name: `Billing Guard ${suffix}`,
          description: 'Checks invoice anomalies',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.1:8b',
            temperature: 0.2,
            maxTokens: 2048,
          },
          toolPermissions: ['read-invoices'],
          budgetLimit: 40,
        }),
      });
      expect(create2Res.status).toBe(201);
      const agent2 = AgentResponse.parse(await create2Res.json());

      // 3. GET /agents pagination + status/search filtering
      const pagedRes = await fetch(`${baseUrl}/agents?page=1&limit=1`, {
        headers: devHeaders,
      });
      expect(pagedRes.status).toBe(200);
      const paged = PaginatedAgentsResponse.parse(await pagedRes.json());
      expect(paged.items).toHaveLength(1);
      expect(paged.pagination.total).toBe(2);
      expect(paged.pagination.totalPages).toBe(2);
      expect(paged.pagination.hasNext).toBe(true);

      const searchRes = await fetch(`${baseUrl}/agents?status=draft&search=billing`, {
        headers: devHeaders,
      });
      expect(searchRes.status).toBe(200);
      const searched = PaginatedAgentsResponse.parse(await searchRes.json());
      expect(searched.items.map((a) => a.id)).toEqual([agent2.id]);

      // 4. GET /agents/:id returns explicit tool permission details & readiness scorecard
      const detailsRes = await fetch(`${baseUrl}/agents/${agent1.id}`, { headers: devHeaders });
      expect(detailsRes.status).toBe(200);
      const details = AgentDetailsResponse.parse(await detailsRes.json());
      expect(details.toolPermissions).toEqual(['read-tickets', 'search-kb']);
      expect(details.toolPermissionDetails).toHaveLength(2);
      expect(details.readinessScorecard?.status).toBe('not_ready');

      // Cross-tenant GET returns 404
      const crossTenantRes = await fetch(`${baseUrl}/agents/${agent1.id}`, {
        headers: { Authorization: `Bearer ${adminB.accessToken}` },
      });
      expect(crossTenantRes.status).toBe(404);

      // 5. PATCH /agents/:id works while draft
      const patchDraftRes = await fetch(`${baseUrl}/agents/${agent1.id}`, {
        method: 'PATCH',
        headers: devHeaders,
        body: JSON.stringify({
          description: 'Triages tier-1 support tickets',
          toolPermissions: ['read-tickets'],
        }),
      });
      expect(patchDraftRes.status).toBe(200);
      const patchedDraft = AgentResponse.parse(await patchDraftRes.json());
      expect(patchedDraft.description).toBe('Triages tier-1 support tickets');
      expect(patchedDraft.toolPermissions).toEqual(['read-tickets']);

      // 6. Promote without passing evaluation -> 400
      const unreadyPromoteRes = await fetch(`${baseUrl}/agents/${agent1.id}/promote`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ targetStatus: 'staging' }),
      });
      expect(unreadyPromoteRes.status).toBe(400);

      // Run evaluation to unlock staging readiness
      const evalRes = await fetch(`${baseUrl}/agents/${agent1.id}/evaluations`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          passRate: 0.95,
          promptInjectionPassed: true,
        }),
      });
      expect(evalRes.status).toBe(200);
      const evaluated = AgentResponse.parse(await evalRes.json());
      expect(evaluated.readinessScorecard?.status).toBe('ready_for_staging');
      expect(evaluated.readinessScorecard?.evaluationPassed).toBe(true);

      // Direct draft -> production blocked -> 400
      const directProdRes = await fetch(`${baseUrl}/agents/${agent1.id}/promote`, {
        method: 'POST',
        headers: adminAHeaders,
        body: JSON.stringify({ targetStatus: 'production' }),
      });
      expect(directProdRes.status).toBe(400);

      // Promote draft -> staging -> 200
      const stagingRes = await fetch(`${baseUrl}/agents/${agent1.id}/promote`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ targetStatus: 'staging' }),
      });
      expect(stagingRes.status).toBe(200);
      const staged = AgentResponse.parse(await stagingRes.json());
      expect(staged.status).toBe('staging');
      expect(staged.version).toBe(2);
      expect(staged.readinessScorecard?.status).toBe('ready_for_staging');

      // 7. PATCH rejected once no longer draft -> 409
      const patchStagingRes = await fetch(`${baseUrl}/agents/${agent1.id}`, {
        method: 'PATCH',
        headers: devHeaders,
        body: JSON.stringify({ description: 'Should be rejected' }),
      });
      expect(patchStagingRes.status).toBe(409);

      // 8. Developer lacks executions:approve -> staging -> production returns 403
      const devProdRes = await fetch(`${baseUrl}/agents/${agent1.id}/promote`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ targetStatus: 'production' }),
      });
      expect(devProdRes.status).toBe(403);

      // Admin has executions:approve -> staging -> production returns 200 and records agent_versions
      const adminProdRes = await fetch(`${baseUrl}/agents/${agent1.id}/promote`, {
        method: 'POST',
        headers: adminAHeaders,
        body: JSON.stringify({ targetStatus: 'production' }),
      });
      expect(adminProdRes.status).toBe(200);
      const prodAgent = AgentResponse.parse(await adminProdRes.json());
      expect(prodAgent.status).toBe('production');
      expect(prodAgent.version).toBe(3);
      expect(prodAgent.readinessScorecard?.status).toBe('production_ready');

      if (pgClient !== undefined) {
        const versionRows = await pgClient.db
          .select()
          .from(agentVersions)
          .where(eq(agentVersions.agentId, agent1.id));
        expect(versionRows.length).toBeGreaterThanOrEqual(2);
      }

      // Phase 46: Release history & promote-to-staging / promote-to-production canary workflow
      const relAgentRes = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({
          name: `Release Agent ${suffix}`,
          description: 'Phase 46 release pipeline agent',
          prompt: 'Prompt v1',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.1:8b',
            temperature: 0.2,
            maxTokens: 1024,
          },
          toolPermissions: ['read-logs'],
          budgetLimit: 30,
        }),
      });
      expect(relAgentRes.status).toBe(201);
      const relAgent = AgentResponse.parse(await relAgentRes.json());

      await fetch(`${baseUrl}/agents/${relAgent.id}/evaluations`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ passRate: 0.96, promptInjectionPassed: true }),
      });

      const stageRes = await fetch(`${baseUrl}/agents/${relAgent.id}/promote-to-staging`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ comment: 'Staging gate check' }),
      });
      expect(stageRes.status).toBe(200);

      const prodRes = await fetch(`${baseUrl}/agents/${relAgent.id}/promote-to-production`, {
        method: 'POST',
        headers: adminAHeaders,
        body: JSON.stringify({
          comment: 'Canary 10%',
          canaryPercentage: 10,
          canaryDurationMinutes: 60,
        }),
      });
      expect(prodRes.status).toBe(200);
      const prodPayload = (await prodRes.json()) as { readonly release: unknown };
      const parsedRel = AgentReleaseResponse.parse(prodPayload.release);
      expect(parsedRel.canaryPercentage).toBe(10);
      expect(parsedRel.toStatus).toBe('production');

      // Phase 47: Agent versions list, diff & rollback against live Postgres
      const versionsRes = await fetch(`${baseUrl}/agents/${relAgent.id}/versions`, {
        headers: devHeaders,
      });
      expect(versionsRes.status).toBe(200);
      const versionsBody = (await versionsRes.json()) as {
        readonly items: readonly { readonly versionNumber: number }[];
      };
      expect(versionsBody.items.length).toBeGreaterThanOrEqual(2);

      const diffRes = await fetch(`${baseUrl}/agents/${relAgent.id}/versions/diff?from=2&to=3`, {
        headers: devHeaders,
      });
      expect(diffRes.status).toBe(200);
      const diffPayload = AgentVersionDiffResponse.parse(await diffRes.json());
      expect(diffPayload.fromVersionNumber).toBe(2);
      expect(diffPayload.toVersionNumber).toBe(3);

      // Missing rollback reason rejected -> 400
      const badRollbackRes = await fetch(`${baseUrl}/agents/${relAgent.id}/rollback/2`, {
        method: 'POST',
        headers: adminAHeaders,
        body: JSON.stringify({ reason: '' }),
      });
      expect(badRollbackRes.status).toBe(400);

      const rollbackRes = await fetch(`${baseUrl}/agents/${relAgent.id}/rollback/2`, {
        method: 'POST',
        headers: adminAHeaders,
        body: JSON.stringify({ reason: 'Canary regression detected, rolling back to v2' }),
      });
      expect(rollbackRes.status).toBe(200);
      const rollbackPayload = RollbackAgentResponse.parse(await rollbackRes.json());
      expect(rollbackPayload.restoredFromVersionNumber).toBe(2);
      expect(rollbackPayload.release.isRollback).toBe(true);
      expect(rollbackPayload.newExecutionContext.regeneratedIdempotencyKeys.length).toBeGreaterThan(
        0
      );

      // Phase 48: Live Canary Deployment creation, traffic routing & auto-rollback
      const canaryStartRes = await fetch(`${baseUrl}/agents/${relAgent.id}/canary`, {
        method: 'POST',
        headers: adminAHeaders,
        body: JSON.stringify({
          baselineVersionNumber: 2,
          canaryVersionNumber: 3,
          percentage: 25,
          durationMinutes: 60,
          successCriteria: {
            maxErrorRatePct: 10,
            maxLatencyDeltaMs: 300,
            maxCostDeltaUsd: 0.05,
            minSamples: 5,
          },
        }),
      });
      expect(canaryStartRes.status).toBe(201);
      const startedCanary = CanaryDeploymentResponse.parse(await canaryStartRes.json());
      expect(startedCanary.status).toBe('active');

      const routeRes = await fetch(`${baseUrl}/agents/${relAgent.id}/canary/route`, {
        method: 'POST',
        headers: devHeaders,
        body: JSON.stringify({ incidentKey: 'live-canary-inc-01' }),
      });
      expect(routeRes.status).toBe(200);
      const routed = CanaryRouteResponse.parse(await routeRes.json());
      expect(routed.canaryId).toBe(startedCanary.id);

      await fetch(`${baseUrl}/agents/${relAgent.id}/canary/record-sample`, {
        method: 'POST',
        headers: adminAHeaders,
        body: JSON.stringify({ cohort: 'canary', isError: false, latencyMs: 110, costUsd: 0.002 }),
      });
      await fetch(`${baseUrl}/agents/${relAgent.id}/canary/record-sample`, {
        method: 'POST',
        headers: adminAHeaders,
        body: JSON.stringify({ cohort: 'canary', isError: true, latencyMs: 120, costUsd: 0.002 }),
      });
      const rollbackEvalRes = await fetch(
        `${baseUrl}/agents/${relAgent.id}/canary/record-sample`,
        {
          method: 'POST',
          headers: adminAHeaders,
          body: JSON.stringify({ cohort: 'canary', isError: true, latencyMs: 130, costUsd: 0.002 }),
        }
      );
      expect(rollbackEvalRes.status).toBe(200);
      const rollbackEval = CanaryEvaluationResponse.parse(await rollbackEvalRes.json());
      expect(rollbackEval.action).toBe('auto_rollback');
      expect(rollbackEval.canary.status).toBe('rolled_back');

      const canaryHistoryRes = await fetch(`${baseUrl}/agents/${relAgent.id}/canary/history`, {
        headers: devHeaders,
      });
      expect(canaryHistoryRes.status).toBe(200);
      const canaryHistoryBody = (await canaryHistoryRes.json()) as {
        readonly items: unknown[];
      };
      expect(canaryHistoryBody.items).toHaveLength(1);

      // 9. DELETE /agents/:id soft-deletes (sets deletedAt) and excludes from GET
      const deleteRes = await fetch(`${baseUrl}/agents/${agent2.id}`, {
        method: 'DELETE',
        headers: adminAHeaders,
      });
      expect(deleteRes.status).toBe(200);

      const getDeletedRes = await fetch(`${baseUrl}/agents/${agent2.id}`, {
        headers: devHeaders,
      });
      expect(getDeletedRes.status).toBe(404);

      if (pgClient !== undefined) {
        const [deletedRow] = await pgClient.db
          .select()
          .from(agents)
          .where(eq(agents.id, agent2.id));
        expect(deletedRow?.deletedAt).not.toBeNull();
      }
    }, 60_000);
  }
);
