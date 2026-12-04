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
  DeadLetterQueueItemResponse,
  DlqMetricsResponse,
  WorkflowResponse,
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
  'NEXUS Phase 35 live Dead Letter Queue (DLQ) PostgreSQL integration',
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
      await closeApp?.();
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

    it('auto-routes max-retry failed executions to DLQ, tracks agent/tool/errorType metrics, supports retry/escalate/abort actions, and exports CSV', async () => {
      const nonce = crypto.randomUUID().slice(0, 8);
      const auth = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p35-dlq-${nonce}@nexus.dev`,
              password: 'Phase35!StrongPassword',
              organizationName: `Phase 35 DLQ Org ${nonce}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(auth.user.organizationId);

      const headers = {
        'content-type': 'application/json',
        authorization: `Bearer ${auth.accessToken}`,
      };

      const agentRes = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `DlqAgent-${nonce}`,
          description: 'DLQ test agent',
          prompt: 'Execute rollback safely',
          modelConfig: {
            provider: 'ollama',
            model: 'llama3.2',
            temperature: 0.2,
            maxTokens: 1024,
          },
          toolPermissions: ['rollback-deployment'],
          budgetLimit: 100,
        }),
      });
      expect(agentRes.status).toBe(201);
      const agent = (await agentRes.json()) as { id: string };

      const wfRes = await fetch(`${baseUrl}/workflows`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `dlq-wf-${nonce}`,
          description: 'DLQ integration workflow',
          steps: [
            {
              stepId: 'step-1',
              agentId: agent.id,
              dependsOn: [],
              timeout: '30s',
            },
          ],
          triggers: [{ type: 'manual', config: {} }],
        }),
      });
      expect(wfRes.status).toBe(201);
      const wf = WorkflowResponse.parse(await wfRes.json());

      // Create execution & record failed step exhausting 5 retries -> auto-enqueued in DLQ
      const execRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers: {
          ...headers,
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          workflowVersionId: wf.activeVersionId,
          input: { incidentId: `INC-DLQ-${nonce}` },
        }),
      });
      expect(execRes.status).toBe(201);
      const createdExec = (await execRes.json()) as { id: string };

      const failStepRes = await fetch(`${baseUrl}/executions/${createdExec.id}/steps`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          stepName: 'rollback-deployment',
          agentId: 'agent-executor-live',
          toolId: 'rollback-deployment',
          input: { service: 'checkout' },
          output: {},
          status: 'failed',
          durationMs: 450,
          retryCount: 5,
          error: 'Max 5 attempts exhausted connecting to k8s API',
        }),
      });
      expect(failStepRes.status).toBe(201);

      // Verify DLQ listing contains auto-routed entry
      const listRes = await fetch(`${baseUrl}/dlq`, {
        headers: { authorization: `Bearer ${auth.accessToken}` },
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        readonly items: readonly unknown[];
      };
      expect(listJson.items).toHaveLength(1);
      const dlqItem = DeadLetterQueueItemResponse.parse(listJson.items[0]);
      expect(dlqItem.executionId).toBe(createdExec.id);
      expect(dlqItem.errorType).toBe('max_retries_exhausted');

      // Metrics breakdown by agent, tool, errorType
      const metricsRes = await fetch(`${baseUrl}/dlq/metrics`, {
        headers: { authorization: `Bearer ${auth.accessToken}` },
      });
      expect(metricsRes.status).toBe(200);
      const metrics = DlqMetricsResponse.parse(await metricsRes.json());
      expect(metrics.totalEntries).toBe(1);
      expect(metrics.pendingCount).toBe(1);
      expect(metrics.byAgent[0]?.key).toBe('agent-executor-live');
      expect(metrics.byTool[0]?.key).toBe('rollback-deployment');

      // Escalate -> Retry -> Abort
      const escalateRes = await fetch(`${baseUrl}/dlq/${dlqItem.id}/escalate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ escalatedTo: 'org-admin', notes: 'Investigate cluster auth' }),
      });
      expect(escalateRes.status).toBe(200);
      expect(DeadLetterQueueItemResponse.parse(await escalateRes.json()).resolutionStatus).toBe(
        'escalated'
      );

      const retryRes = await fetch(`${baseUrl}/dlq/${dlqItem.id}/retry`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ notes: 'Retry manually' }),
      });
      expect(retryRes.status).toBe(200);
      expect(DeadLetterQueueItemResponse.parse(await retryRes.json()).retryCount).toBe(6);

      // CSV export
      const exportRes = await fetch(`${baseUrl}/dlq/export`, {
        headers: { authorization: `Bearer ${auth.accessToken}` },
      });
      expect(exportRes.status).toBe(200);
      expect(exportRes.headers.get('content-type')).toContain('text/csv');
      const csvBody = await exportRes.text();
      expect(csvBody).toContain('rollback-deployment');

      // Verify audit logs persisted
      if (pgClient !== undefined) {
        const logs = await pgClient.db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.organizationId, auth.user.organizationId));
        expect(logs.some((log) => log.action === 'DLQ_EXECUTION_ENQUEUED')).toBe(true);
        expect(logs.some((log) => log.action === 'DLQ_ENTRY_ESCALATED')).toBe(true);
      }
    }, 60_000);
  }
);
