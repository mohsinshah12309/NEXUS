/**
 * @nexus/worker - Standalone Temporal Worker Process Entrypoint
 * Phase 18: Temporal Worker Initialization
 */

import path from 'node:path';

import { config as loadEnv } from 'dotenv';

import { initializeNexusOpenTelemetry } from '@nexus/observability';

import { createExecutionHistoryStoreFromEnv } from './activities/execution-history';
import { createRuntimeIncidentActivities } from './activities/incident.activities';
import { runEventRelay } from './event-relay';
import { connectAndStartWorker, runWorkerWithReconnect } from './worker';
import { startWorkerHeartbeatLoop } from './worker-heartbeat';

for (const key of ['NEXUS_RUNTIME_ENV', 'NEXUS_WORKER_ENV']) {
  const filename = process.env[key];
  if (filename !== undefined && loadEnv({ path: filename }).error)
    throw new Error('Could not read ' + key);
}
if (process.env['NEXUS_RUNTIME_ENV'] === undefined) {
  loadEnv({ path: path.resolve(process.cwd(), '.env') });
  loadEnv({ path: path.resolve(process.cwd(), '../../.env') });
}

async function bootstrap(): Promise<void> {
  const telemetry = initializeNexusOpenTelemetry({ serviceName: 'nexus-worker' });
  const abortController = new AbortController();
  const historyStore = createExecutionHistoryStoreFromEnv(process.env);
  const activities = createRuntimeIncidentActivities(process.env, { historyStore });

  const stop = (): void => {
    abortController.abort();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const eventRelay = runEventRelay(abortController.signal);
  try {
    await runWorkerWithReconnect({
      createWorker: async (config) => {
        const worker = await connectAndStartWorker(config, activities);
        // Startup may wait on PostgreSQL while the Temporal run is already settling.
        void worker.runPromise.catch(() => undefined);
        try {
          const heartbeat = await startWorkerHeartbeatLoop({
            env: process.env,
            taskQueue: config.taskQueue,
            workerId: worker.worker.options.identity,
          });
          const runPromise = worker.runPromise.then(
            async () => heartbeat.stop(),
            async (error: unknown) => {
              await heartbeat.stop();
              throw error;
            }
          );
          return { ...worker, runPromise };
        } catch (error) {
          await worker.shutdown();
          throw error;
        }
      },
      signal: abortController.signal,
      onConnected: (_worker, attempt) => {
        // eslint-disable-next-line no-console
        console.log(`NEXUS Temporal Worker connected (attempt ${attempt})`);
      },
      onReconnectScheduled: (attempt, delayMs, error) => {
        // eslint-disable-next-line no-console
        console.warn(
          `Temporal connection interrupted (${error.message}); retrying attempt ${attempt} in ${delayMs}ms`
        );
      },
    });
  } finally {
    abortController.abort();

    await eventRelay;
    await historyStore.close?.().catch(() => undefined);
    await telemetry.shutdown();
  }
}

void bootstrap();
