import 'reflect-metadata';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AuthTokenResponse,
  EvaluationCaseResponse,
  OfflineEvaluationReportResponse,
  OnlineDriftReportResponse,
} from '@nexus/contracts';
import {
  type PostgresClientHandle,
  auditLogs,
  createPostgresClient,
  disconnectPostgres,
  evaluationCases,
  evaluationRuns,
  getPostgresConfigFromEnv,
  onlineDriftConfigs,
  onlineEvaluations,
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
  'NEXUS Phase 41 live Offline Evaluations Framework PostgreSQL integration',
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
            .delete(onlineEvaluations)
            .where(inArray(onlineEvaluations.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(onlineDriftConfigs)
            .where(inArray(onlineDriftConfigs.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(evaluationRuns)
            .where(inArray(evaluationRuns.organizationId, createdOrgIds))
            .catch(() => undefined);
          await pgClient.db
            .delete(evaluationCases)
            .where(inArray(evaluationCases.organizationId, createdOrgIds))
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

    it('runs 52-case baseline suite & stores persisted evaluation cases/runs in PostgreSQL', async () => {
      const unique = crypto.randomUUID().slice(0, 8);
      const regRes = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: `eval-${unique}@nexus.dev`,
          password: 'Password123!',
          organizationName: `EvalOrg-${unique}`,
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

      const runRes = await fetch(`${baseUrl}/evaluations/runs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          agentVersionId: 'agent-ver-baseline-1',
          evaluatorMode: 'exact_match',
          includeBaselineSuite: true,
        }),
      });
      expect(runRes.status).toBe(201);
      const report = OfflineEvaluationReportResponse.parse(await runRes.json());
      expect(report.totalCases).toBe(52);
      expect(report.passRate).toBe(1);

      const getRes = await fetch(`${baseUrl}/evaluations/runs/${report.runId}`, {
        headers: { authorization: `Bearer ${auth.accessToken}` },
      });
      expect(getRes.status).toBe(200);
      expect(OfflineEvaluationReportResponse.parse(await getRes.json()).runId).toBe(report.runId);

      const caseRes = await fetch(`${baseUrl}/evaluations/cases`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          caseKey: `db-case-${unique}`,
          workflowId: 'incident-investigation-v1',
          datasetVersion: 'v1.0',
          category: 'database-connection-failure',
          input: { service: 'postgres-primary' },
          expectedOutput: { diagnosis: 'connection pool exhausted' },
          expectedTools: ['read-logs'],
          riskLevel: 'medium',
          tags: ['db-connection'],
        }),
      });
      expect(caseRes.status).toBe(201);
      expect(EvaluationCaseResponse.parse(await caseRes.json()).caseKey).toBe(`db-case-${unique}`);

      // Phase 44: Online evaluation & drift auto-pause check against Postgres
      const driftCfgRes = await fetch(`${baseUrl}/evaluations/online/config`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          agentId: 'agent-live-drift',
          sampleRate: 0.1,
          dropThresholdPct: 0.05,
          autoPauseOnDrift: true,
        }),
      });
      expect(driftCfgRes.status).toBe(200);

      const prevTs = new Date(Date.now() - 9 * 86_400_000).toISOString();
      const currTs = new Date(Date.now() - 1 * 86_400_000).toISOString();
      await fetch(`${baseUrl}/evaluations/online/sample`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          executionId: `live-prev-${unique}`,
          agentId: 'agent-live-drift',
          actualOutput: { status: 'ok' },
          humanBaselineOutput: { status: 'ok' },
          toolsCalled: ['read-logs'],
          expectedTools: ['read-logs'],
          policyCompliant: true,
          latencyMs: 120,
          costUsd: 0.001,
          forceSample: true,
          evaluatedAt: prevTs,
        }),
      });
      const regressedSample = await fetch(`${baseUrl}/evaluations/online/sample`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          executionId: `live-curr-${unique}`,
          agentId: 'agent-live-drift',
          actualOutput: { wrong: true },
          humanBaselineOutput: { status: 'ok' },
          toolsCalled: [],
          expectedTools: ['read-logs'],
          policyCompliant: true,
          latencyMs: 400,
          costUsd: 0.003,
          forceSample: true,
          evaluatedAt: currTs,
        }),
      });
      expect(regressedSample.status).toBe(200);
      const sampledPayload = (await regressedSample.json()) as {
        readonly sampled: boolean;
        readonly report: unknown;
      };
      const driftReport = OnlineDriftReportResponse.parse(sampledPayload.report);
      expect(driftReport.driftAlertTriggered).toBe(true);
      expect(driftReport.paused).toBe(true);
    }, 60_000);
  }
);
