import 'reflect-metadata';
import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Client, Connection } from '@temporalio/client';
import { expect, it, vi } from 'vitest';

import { loadLocalHttp, runLoad } from '@nexus/shared';

import type * as AppFactory from '../../apps/api/src/app';
function ready(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Worker startup timeout')), 20000);
    child.on('message', (message: unknown): void => {
      if ((message as { kind?: string }).kind === 'ready') {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('Worker exited'));
    });
  });
}
it.runIf(process.env['NEXUS_LOCAL_LOAD_TEST'] === '1')(
  'measures a live API and real Temporal orchestration under bounded local load',
  async () => {
    vi.stubEnv('JWT_SECRET', 'local-load-fixture-secret-32-characters-long');
    vi.stubEnv('KEEPALIVE_PING_URL', '');
    vi.stubEnv('MONGODB_URI', '');
    vi.stubEnv('DATABASE_URL', 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational');
    vi.stubEnv('TEMPORAL_ADDRESS', '127.0.0.1:7233');
    vi.stubEnv('LLM_PROVIDER', 'ollama');
    vi.stubEnv('OLLAMA_BASE_URL', 'http://127.0.0.1:9');
    const { createApiApp } = (await import(
      pathToFileURL(path.resolve('apps/api/dist/app.js')).href
    )) as typeof AppFactory;
    const app = await createApiApp(undefined, { quiet: true });
    let child: ChildProcess | undefined,
      connection: Connection | undefined,
      closed: Promise<number | null> | undefined;
    try {
      await app.listen(0, '127.0.0.1');
      const address = (app.getHttpServer() as { address: () => AddressInfo }).address();
      const http = await loadLocalHttp('http://127.0.0.1:' + address.port + '/health', 40, 4);
      expect(http.errors).toBe(0);
      const taskQueue = 'phase126-' + randomUUID();
      child = fork(path.resolve('apps/worker/src/testing/scaling-worker.ts'), [], {
        execArgv: ['--import', 'tsx'],
        env: { ...process.env, SCALING_QUEUE: taskQueue, SCALING_REPLICA: 'load' },
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      });
      closed = new Promise((resolve) => child?.once('exit', resolve));
      child.stderr?.on('data', () => undefined);
      await ready(child);
      connection = await Connection.connect({ address: '127.0.0.1:7233' });
      const client = new Client({ connection, namespace: 'default' });
      const worker = await runLoad(
        async () => {
          const id = randomUUID();
          const result = (await client.workflow.execute('IncidentInvestigationWorkflow', {
            workflowId: 'phase126-' + id,
            taskQueue,
            workflowExecutionTimeout: '30 seconds',
            args: [
              {
                executionId: id,
                incidentId: id,
                organizationId: 'local-test',
                title: 'Load fixture',
                description: 'No external tool or model',
                severity: 'low',
                affectedServices: ['api'],
              },
            ],
          })) as { status: string };
          return result.status === 'completed' ? 200 : 500;
        },
        12,
        3
      );
      expect(worker.errors).toBe(0);
      process.stdout.write('Local load measurements ' + JSON.stringify({ http, worker }) + '\n');
    } finally {
      if (child?.connected === true) child.send('drain');
      if (closed !== undefined) await closed;
      await connection?.close();
      await app.close();
      vi.unstubAllEnvs();
    }
  },
  120000
);
