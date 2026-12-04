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
  CheckpointReplayResponse,
  ExecutionCostBreakdownResponse,
  ExecutionDetailsResponse,
  ExecutionHistoryItemResponse,
  ExecutionReplayTimelineResponse,
  ExecutionSearchResponse,
  ExecutionStatsResponse,
  ExecutionStepResponse,
  OrganizationResponse,
  PruneExecutionRetentionResponse,
  ReplayStepSnapshotSchema,
  ResumeExecutionResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  auditLogs,
  createPostgresClient,
  disconnectPostgres,
  executions,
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
  'NEXUS Phase 32 live Execution History Persistence, Query, Export & Retention integration',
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
    }, 30_000);

    afterAll(async () => {
      await closeApp?.();
      if (pgClient !== undefined) {
        if (createdOrgIds.length > 0) {
          await pgClient.db
            .delete(auditLogs)
            .where(inArray(auditLogs.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(executions)
            .where(inArray(executions.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(organizations)
            .where(inArray(organizations.id, createdOrgIds))
            .catch(() => undefined);
        }
        await disconnectPostgres(pgClient.pool);
      }
    });

    it('persists execution & immutable steps in PostgreSQL, queries with filters, exports JSON/CSV, soft-deletes, and enforces org retention', async () => {
      const nonce = crypto.randomUUID().slice(0, 8);
      const password = 'Phase32!StrongPassword';

      const regRes = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: `exec-admin-${nonce}@nexus.dev`,
          password,
          organizationName: `Execution History Org ${nonce}`,
        }),
      });
      expect(regRes.status).toBe(201);
      const admin = AuthTokenResponse.parse(await regRes.json());
      createdOrgIds.push(admin.user.organizationId);

      const authHeaders = {
        'content-type': 'application/json',
        authorization: `Bearer ${admin.accessToken}`,
      };

      // Create agent & workflow version to reference in execution
      const agentRes = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: `ExecAgent-${nonce}`,
          description: 'Execution history test agent',
          prompt: 'Triage incidents',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.2',
            temperature: 0.2,
            maxTokens: 1024,
          },
          toolPermissions: ['read-logs'],
          budgetLimit: 100,
        }),
      });
      expect(agentRes.status).toBe(201);
      const agent = (await agentRes.json()) as { id: string };

      const wfRes = await fetch(`${baseUrl}/workflows`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: `Incident-History-WF-${nonce}`,
          description: 'Two-step flow',
          steps: [
            {
              stepId: 'triage',
              agentId: agent.id,
              dependsOn: [],
              timeout: '30s',
            },
          ],
          triggers: [{ type: 'manual', config: {} }],
        }),
      });
      expect(wfRes.status).toBe(201);
      const wf = (await wfRes.json()) as { activeVersionId: string };

      // 1. Create persisted execution
      const createExecRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          workflowVersionId: wf.activeVersionId,
          agentId: agent.id,
          input: { incidentId: `INC-${nonce}` },
        }),
      });
      expect(createExecRes.status).toBe(201);
      const createdExec = (await createExecRes.json()) as { id: string };

      // 2. Append two immutable execution steps
      const step1Res = await fetch(`${baseUrl}/executions/${createdExec.id}/steps`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          stepName: 'triage',
          agentId: agent.id,
          toolId: 'read-logs',
          input: { query: 'ERROR' },
          output: { matchedLines: 4 },
          status: 'completed',
          durationMs: 215,
          retryCount: 0,
          costUsd: 0.004,
          tokens: 320,
        }),
      });
      expect(step1Res.status).toBe(201);
      ExecutionStepResponse.parse(await step1Res.json());

      const step2Res = await fetch(`${baseUrl}/executions/${createdExec.id}/steps`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          stepName: 'verify-recovery',
          agentId: agent.id,
          input: { check: 'health' },
          output: { healthy: true },
          status: 'completed',
          durationMs: 90,
          retryCount: 1,
          costUsd: 0.002,
          tokens: 180,
        }),
      });
      expect(step2Res.status).toBe(201);

      const statusRes = await fetch(`${baseUrl}/executions/${createdExec.id}/status`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ status: 'completed' }),
      });
      expect(statusRes.status).toBe(200);
      const completedExec = ExecutionHistoryItemResponse.parse(await statusRes.json());
      expect(completedExec.status).toBe('completed');
      expect(completedExec.totalTokens).toBe(500);

      // 3. Query filtered history & details
      const listRes = await fetch(
        `${baseUrl}/executions?agentId=${agent.id}&workflowVersionId=${wf.activeVersionId}&status=completed`,
        { headers: { authorization: `Bearer ${admin.accessToken}` } }
      );
      expect(listRes.status).toBe(200);
      const listPayload = (await listRes.json()) as { readonly items: readonly unknown[] };
      expect(listPayload.items).toHaveLength(1);

      const detailRes = await fetch(`${baseUrl}/executions/${createdExec.id}`, {
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      expect(detailRes.status).toBe(200);
      const details = ExecutionDetailsResponse.parse(await detailRes.json());
      expect(details.steps.map((s) => s.stepName)).toEqual(['triage', 'verify-recovery']);

      // 4. JSON & CSV exports
      const jsonExportRes = await fetch(
        `${baseUrl}/executions/${createdExec.id}/export?format=json`,
        { headers: { authorization: `Bearer ${admin.accessToken}` } }
      );
      expect(jsonExportRes.status).toBe(200);
      expect(jsonExportRes.headers.get('content-type')).toContain('application/json');
      const parsedExport = ExecutionDetailsResponse.parse(await jsonExportRes.json());
      expect(parsedExport.steps).toHaveLength(2);

      const csvExportRes = await fetch(
        `${baseUrl}/executions/${createdExec.id}/export?format=csv`,
        {
          headers: { authorization: `Bearer ${admin.accessToken}` },
        }
      );
      expect(csvExportRes.status).toBe(200);
      expect(csvExportRes.headers.get('content-type')).toContain('text/csv');
      const csvText = await csvExportRes.text();
      expect(csvText).toContain('"triage"');
      expect(csvText).toContain('"verify-recovery"');

      // 5. Soft delete retains compliance record & immutable steps
      const deleteRes = await fetch(`${baseUrl}/executions/${createdExec.id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      expect(deleteRes.status).toBe(200);
      const softDeleted = ExecutionHistoryItemResponse.parse(await deleteRes.json());
      expect(softDeleted.deletedAt).not.toBeNull();

      const activeAfterDelete = await fetch(`${baseUrl}/executions`, {
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      const activeList = (await activeAfterDelete.json()) as { readonly items: readonly unknown[] };
      expect(activeList.items).toHaveLength(0);

      const complianceRes = await fetch(
        `${baseUrl}/executions/${createdExec.id}?includeDeleted=true`,
        { headers: { authorization: `Bearer ${admin.accessToken}` } }
      );
      expect(complianceRes.status).toBe(200);
      const complianceDetails = ExecutionDetailsResponse.parse(await complianceRes.json());
      expect(complianceDetails.steps).toHaveLength(2);

      // 6. Configurable retention pruning (org retentionDays = 30)
      const orgPatchRes = await fetch(
        `${baseUrl}/organizations/${admin.user.organizationId}/settings`,
        {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({ retentionDays: 30 }),
        }
      );
      expect(orgPatchRes.status).toBe(200);
      expect(OrganizationResponse.parse(await orgPatchRes.json()).settings.retentionDays).toBe(30);

      const staleExecRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ workflowVersionId: wf.activeVersionId, input: { stale: true } }),
      });
      expect(staleExecRes.status).toBe(201);
      const staleExec = (await staleExecRes.json()) as { id: string };

      if (pgClient !== undefined) {
        await pgClient.db
          .update(executions)
          .set({ startedAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000) })
          .where(eq(executions.id, staleExec.id));
      }

      const pruneRes = await fetch(`${baseUrl}/executions/retention/prune`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ dryRun: false }),
      });
      expect(pruneRes.status).toBe(200);
      const pruned = PruneExecutionRetentionResponse.parse(await pruneRes.json());
      expect(pruned.retentionDays).toBe(30);
      expect(pruned.prunedCount).toBe(1);
      // 7. Phase 33 Workflow Replay & Checkpoint Restart (source execution stays unmodified)
      const replayRes = await fetch(`${baseUrl}/executions/${createdExec.id}/replay`, {
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      expect(replayRes.status).toBe(200);
      const replayTimeline = ExecutionReplayTimelineResponse.parse(await replayRes.json());
      expect(replayTimeline.deterministic).toBe(true);
      expect(replayTimeline.totalSteps).toBe(2);
      const step2Id = replayTimeline.timeline[1]?.stepId;
      expect(step2Id).toBeTruthy();

      const inspectRes = await fetch(
        `${baseUrl}/executions/${createdExec.id}/replay/steps/${step2Id}`,
        { headers: { authorization: `Bearer ${admin.accessToken}` } }
      );
      expect(inspectRes.status).toBe(200);
      const inspectedStep = ReplayStepSnapshotSchema.parse(await inspectRes.json());
      expect(inspectedStep.stateBefore['matchedLines']).toBe(4);

      const checkpointRes = await fetch(
        `${baseUrl}/executions/${createdExec.id}/replay/checkpoint`,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ fromStepIndex: 1, reason: 'Live checkpoint integration check' }),
        }
      );
      expect(checkpointRes.status).toBe(201);
      const checkpointPayload = CheckpointReplayResponse.parse(await checkpointRes.json());
      expect(checkpointPayload.newExecutionId).not.toBe(createdExec.id);
      expect(checkpointPayload.generatedIdempotencyKeys).toHaveLength(1);

      // 8. Phase 34 Checkpoint Resume on the forked execution + audit check
      const resumeRes = await fetch(
        `${baseUrl}/executions/${checkpointPayload.newExecutionId}/resume`,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            reason: 'worker_crash_redelivery',
            workerId: 'worker-standby-01',
            expectedSteps: ['triage', 'verify-recovery'],
          }),
        }
      );
      expect(resumeRes.status).toBe(200);
      const resumedPayload = ResumeExecutionResponse.parse(await resumeRes.json());
      expect(resumedPayload.resumeMetadata.resumeCount).toBe(1);
      expect(resumedPayload.resumeMetadata.reason).toBe('worker_crash_redelivery');
      expect(
        resumedPayload.resumeMetadata.regeneratedIdempotencyKeys.length
      ).toBeGreaterThanOrEqual(1);

      // 9. Phase 38 Execution Explorer API (/search, /stats, /:id/trace, /:id/cost, /:id/steps)
      const searchActiveRes = await fetch(
        `${baseUrl}/executions/search?q=${encodeURIComponent(createdExec.id)}`,
        { headers: { authorization: `Bearer ${admin.accessToken}` } }
      );
      expect(searchActiveRes.status).toBe(200);
      expect(searchActiveRes.headers.get('x-ratelimit-limit')).toBe('100');
      const searchActivePayload = ExecutionSearchResponse.parse(await searchActiveRes.json());
      expect(searchActivePayload.limit).toBe(20);
      expect(
        searchActivePayload.items.some((item) => item.id === checkpointPayload.newExecutionId)
      ).toBe(true);

      const searchDeletedRes = await fetch(
        `${baseUrl}/executions/search?q=${encodeURIComponent('verify-recovery')}&includeDeleted=true`,
        { headers: { authorization: `Bearer ${admin.accessToken}` } }
      );
      expect(searchDeletedRes.status).toBe(200);
      const searchDeletedPayload = ExecutionSearchResponse.parse(await searchDeletedRes.json());
      expect(searchDeletedPayload.items.some((item) => item.id === createdExec.id)).toBe(true);

      const statsRes = await fetch(`${baseUrl}/executions/stats`, {
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      expect(statsRes.status).toBe(200);
      const statsPayload = ExecutionStatsResponse.parse(await statsRes.json());
      expect(statsPayload.totalExecutions).toBeGreaterThanOrEqual(1);

      const traceRes = await fetch(`${baseUrl}/executions/${createdExec.id}/trace`, {
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      expect(traceRes.status).toBe(200);
      const tracePayload = (await traceRes.json()) as {
        readonly format?: string;
        readonly report?: { readonly executionId?: string };
      };
      expect(tracePayload.format).toBe('nexus-otel-trace-v1');
      expect(tracePayload.report?.executionId).toBe(createdExec.id);

      const costRes = await fetch(`${baseUrl}/executions/${createdExec.id}/cost`, {
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      expect(costRes.status).toBe(200);
      const costPayload = ExecutionCostBreakdownResponse.parse(await costRes.json());
      expect(costPayload.currency).toBe('USD');
      expect(costPayload.stepCount).toBe(2);

      const stepsPagedRes = await fetch(
        `${baseUrl}/executions/${createdExec.id}/steps?page=1&includeDeleted=true`,
        {
          headers: { authorization: `Bearer ${admin.accessToken}` },
        }
      );
      expect(stepsPagedRes.status).toBe(200);
      const stepsPaged = (await stepsPagedRes.json()) as {
        readonly limit: number;
        readonly items: unknown[];
      };
      expect(stepsPaged.limit).toBe(20);
      expect(stepsPaged.items).toHaveLength(2);
    }, 60_000);
  }
);
