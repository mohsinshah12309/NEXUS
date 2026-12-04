import 'reflect-metadata';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuthTokenResponse, StartIncidentWorkflowResponse } from '@nexus/contracts';
import {
  type PostgresClientHandle,
  createPostgresClient,
  disconnectPostgres,
  getPostgresConfigFromEnv,
  organizations,
  runPostgresMigrations,
} from '@nexus/shared';

import type * as AppFactoryModule from '../../apps/api/src/app';
import type * as WorkerModule from '../../apps/worker/src/index';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

function probeTcp(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(1500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

const rawTemporalAddress = process.env['TEMPORAL_ADDRESS']?.trim() ?? '';
const temporalAddress = rawTemporalAddress.length > 0 ? rawTemporalAddress : 'localhost:7233';
const [temporalHost = 'localhost', temporalPortStr = '7233'] = temporalAddress.split(':');
const isTemporalReachable = await probeTcp(temporalHost, Number.parseInt(temporalPortStr, 10));
const hasLiveEnv =
  isTemporalReachable &&
  typeof process.env['DATABASE_URL'] === 'string' &&
  process.env['DATABASE_URL'].trim().length > 0 &&
  typeof process.env['JWT_SECRET'] === 'string' &&
  process.env['JWT_SECRET'].trim().length > 0;

describe.runIf(hasLiveEnv)(
  'NEXUS Phase 18 live Temporal Worker & NestJS API durable workflow integration',
  () => {
    let baseUrl = '';
    let closeApp: (() => Promise<void>) | undefined;
    let shutdownWorker: (() => Promise<void>) | undefined;
    let pgClient: PostgresClientHandle | undefined;
    const createdOrgIds: string[] = [];

    beforeAll(async () => {
      const pgConfig = getPostgresConfigFromEnv(process.env, 'relational');
      pgClient = createPostgresClient(pgConfig);
      const migrationsFolder = path.resolve(process.cwd(), 'packages/shared/drizzle');
      await runPostgresMigrations(pgClient.db, migrationsFolder);

      const workerUrl = pathToFileURL(
        path.resolve(process.cwd(), 'apps/worker/dist/index.js')
      ).href;
      const workerLib = (await import(workerUrl)) as typeof WorkerModule;
      const runningWorker = await workerLib.connectAndStartWorker(
        workerLib.resolveTemporalConfig(process.env)
      );
      shutdownWorker = async (): Promise<void> => {
        await runningWorker.shutdown();
      };

      const appUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
      const { createApiApp } = (await import(appUrl)) as typeof AppFactoryModule;

      const app = await createApiApp({ CORS_ORIGINS: undefined }, { quiet: true });
      await app.listen(0, '127.0.0.1');
      const server = app.getHttpServer() as { address(): AddressInfo };
      baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
      closeApp = async (): Promise<void> => {
        await app.close();
      };
    }, 60_000);

    afterAll(async () => {
      if (shutdownWorker !== undefined) {
        await shutdownWorker();
      }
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

    it('connects worker to nexus-default/nexus-incident-queue, starts IncidentInvestigationWorkflow via API, and completes all 5 activities', async () => {
      const suffix = Date.now().toString(36);
      const password = 'Phase18!StrongPassword';

      const admin = AuthTokenResponse.parse(
        await (
          await fetch(`${baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              email: `p18-admin-${suffix}@nexus.dev`,
              password,
              organizationName: `Phase 18 Org ${suffix}`,
            }),
          })
        ).json()
      );
      createdOrgIds.push(admin.user.organizationId);

      const startRes = await fetch(`${baseUrl}/executions/workflows/incident`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${admin.accessToken}`,
        },
        body: JSON.stringify({
          incidentId: `inc-live-${suffix}`,
          title: 'Payment gateway latency surge',
          description: 'Checkout P95 exceeded 3000ms after deploy',
          severity: 'critical',
          affectedServices: ['payment-gateway', 'checkout-api'],
        }),
      });
      expect(startRes.status).toBe(201);
      const started = StartIncidentWorkflowResponse.parse(await startRes.json());
      expect(started.namespace).toBe('nexus-default');
      expect(started.taskQueue).toBe('nexus-incident-queue');
      expect(started.status).toBe('started');

      // Verify actual execution completion on Temporal via client handle
      const { Client, Connection } = await import('@temporalio/client');
      const conn = await Connection.connect({ address: temporalAddress });
      try {
        const client = new Client({ connection: conn, namespace: 'nexus-default' });
        const result = (await client.workflow.getHandle(started.workflowId).result()) as {
          readonly status: string;
          readonly incidentId: string;
          readonly stages: Readonly<
            Record<string, { readonly stage: string; readonly status: string }>
          >;
        };
        expect(result.status).toBe('completed');
        expect(result.incidentId).toBe(`inc-live-${suffix}`);
        expect(Object.keys(result.stages)).toEqual([
          'triage',
          'investigate',
          'planRemediation',
          'executeRemediation',
          'verifyRecovery',
        ]);
      } finally {
        await conn.close();
      }
    }, 60_000);
  }
);
