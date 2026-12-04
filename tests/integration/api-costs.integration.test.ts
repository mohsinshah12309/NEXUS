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
  BudgetCheckResponse,
  BudgetStatusResponse,
  CostHistoryResponse,
  CostModelSchema,
  CostRecordResponse,
  EstimateCostResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  auditLogs,
  budgetLimits,
  costModels,
  costRecords,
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
  'NEXUS Phase 39 live Cost Estimation, Configurable Models & History PostgreSQL integration',
  () => {
    let baseUrl = '';
    let closeApp: (() => Promise<void>) | undefined;
    let pgClient: PostgresClientHandle | undefined;
    const createdOrgIds: string[] = [];

    beforeAll(async () => {
      pgClient = createPostgresClient(getPostgresConfigFromEnv(process.env, 'relational'));
      await runPostgresMigrations(
        pgClient.db,
        path.resolve(process.cwd(), 'packages/shared/drizzle')
      );

      const appUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
      const { createApiApp } = (await import(appUrl)) as typeof AppFactoryModule;
      const app = await createApiApp(undefined, { quiet: true });
      await app.listen(0, '127.0.0.1');
      const address = app.getHttpServer().address() as AddressInfo | null;
      if (address === null) throw new Error('Failed to bind HTTP server');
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
            .delete(budgetLimits)
            .where(inArray(budgetLimits.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(costRecords)
            .where(inArray(costRecords.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(costModels)
            .where(inArray(costModels.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(executions)
            .where(inArray(executions.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(auditLogs)
            .where(inArray(auditLogs.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(organizations)
            .where(inArray(organizations.id, createdOrgIds))
            .catch(() => undefined);
        }
        await disconnectPostgres(pgClient.pool);
      }
    });

    it('configures per-model pricing in Postgres, calculates & records 4-decimal USD execution cost & aggregates history', async () => {
      const unique = crypto.randomUUID().slice(0, 8);
      const regRes = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: `cost-${unique}@nexus.dev`,
          password: 'Password123!',
          organizationName: `CostOrg-${unique}`,
        }),
      });
      if (regRes.status !== 201) {
        throw new Error(`Register failed ${regRes.status}: ${await regRes.text()}`);
      }
      const auth = AuthTokenResponse.parse(await regRes.json());
      createdOrgIds.push(auth.user.organizationId);
      const headers = {
        'content-type': 'application/json',
        authorization: `Bearer ${auth.accessToken}`,
      };

      const agentRes = await fetch(`${baseUrl}/agents`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `cost-agent-${unique}`,
          description: 'Cost test agent',
          prompt: 'Estimate and investigate incidents',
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
      const agent = (await agentRes.json()) as { readonly id: string };

      const wfRes = await fetch(`${baseUrl}/workflows`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: `cost-wf-${unique}`,
          description: 'Cost test workflow',
          steps: [{ stepId: 'triage', agentId: agent.id, dependsOn: [], timeout: '30s' }],
          triggers: [{ type: 'manual', config: {} }],
        }),
      });
      expect(wfRes.status).toBe(201);
      const wf = (await wfRes.json()) as { readonly activeVersionId: string };

      const execRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ workflowVersionId: wf.activeVersionId }),
      });
      expect(execRes.status).toBe(201);
      const exec = (await execRes.json()) as { readonly id: string };

      // Override pricing for gpt-4o
      const putRes = await fetch(`${baseUrl}/costs/models/gpt-4o`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          provider: 'openai',
          inputCostPer1kUsd: 0.004,
          outputCostPer1kUsd: 0.012,
          requestCostUsd: 0.0005,
          isLocal: false,
        }),
      });
      expect(putRes.status).toBe(200);
      const updatedModel = CostModelSchema.parse(await putRes.json());
      expect(updatedModel.inputCostPer1kUsd).toBe(0.004);

      const estRes = await fetch(`${baseUrl}/costs/estimate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          modelName: 'gpt-4o',
          inputTokens: 1000,
          outputTokens: 500,
          toolCostUsd: 0.001,
          infrastructureCostUsd: 0.0005,
          completedSteps: 1,
          totalPlannedSteps: 3,
        }),
      });
      expect(estRes.status).toBe(200);
      const estimate = EstimateCostResponse.parse(await estRes.json());
      // LLM: 0.004 + 0.006 + 0.0005 = 0.0105; Total = 0.0120
      expect(estimate.stepCost.llmCost).toBe(0.0105);
      expect(estimate.stepCost.total).toBe(0.012);

      const recRes = await fetch(`${baseUrl}/costs/records`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          executionId: exec.id,
          modelName: 'gpt-4o',
          inputTokens: 1000,
          outputTokens: 500,
          toolCostUsd: 0.001,
          infrastructureCostUsd: 0.0005,
        }),
      });
      expect(recRes.status).toBe(201);
      const recorded = CostRecordResponse.parse(await recRes.json());
      expect(recorded.total).toBe(0.012);

      const histRes = await fetch(`${baseUrl}/costs/history?granularity=daily`, {
        headers: { authorization: `Bearer ${auth.accessToken}` },
      });
      expect(histRes.status).toBe(200);
      const hist = CostHistoryResponse.parse(await histRes.json());
      expect(hist.totalCostUsd).toBe(0.012);

      if (pgClient !== undefined) {
        const persisted = await pgClient.db
          .select({ totalCost: executions.totalCost })
          .from(executions)
          .where(eq(executions.id, exec.id));
        expect(Number(persisted[0]?.totalCost)).toBeCloseTo(0.012, 4);
      }

      // Phase 40: Configure $0.0120 monthly limit -> 100% spent -> next new execution blocked with HTTP 402
      const putBudgetRes = await fetch(`${baseUrl}/costs/budgets`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          monthlyLimitUsd: 0.012,
          alertThresholdPct: 80,
          hardLimitPct: 100,
          carryOver: false,
          resetDayOfMonth: 1,
        }),
      });
      expect(putBudgetRes.status).toBe(200);
      const budgetStatus = BudgetStatusResponse.parse(await putBudgetRes.json());
      expect(budgetStatus.status).toBe('exceeded');
      expect(budgetStatus.currentSpendUsd).toBe(0.012);

      const checkInProgress = await fetch(`${baseUrl}/costs/budgets/check`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          executionId: exec.id,
          operation: 'llm_call',
          estimatedAdditionalCostUsd: 0.005,
        }),
      });
      expect(checkInProgress.status).toBe(200);
      const inProgressPayload = BudgetCheckResponse.parse(await checkInProgress.json());
      expect(inProgressPayload.allowed).toBe(true);
      expect(inProgressPayload.inProgressAllowed).toBe(true);

      const blockedExecRes = await fetch(`${baseUrl}/executions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ workflowVersionId: wf.activeVersionId }),
      });
      expect(blockedExecRes.status).toBe(402);
    }, 60_000);
  }
);
