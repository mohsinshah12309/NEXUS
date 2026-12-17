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
import { runWorkerWithReconnect } from './worker';
import { startWorkerHeartbeatLoop } from './worker-heartbeat';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

async function bootstrap(): Promise<void> {
  const telemetry = initializeNexusOpenTelemetry({ serviceName: 'nexus-worker' });
  const abortController = new AbortController();
  const historyStore = createExecutionHistoryStoreFromEnv(process.env);
  const activities = createRuntimeIncidentActivities(process.env, { historyStore });
  const heartbeatLoop = await startWorkerHeartbeatLoop({
    env: process.env,
    signal: abortController.signal,
  });

  const stop = (): void => {
    abortController.abort();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const eventRelay = runEventRelay(abortController.signal);
  try {
    await runWorkerWithReconnect({
      activities,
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
    await heartbeatLoop.stop();
    await eventRelay;
    await historyStore.close?.().catch(() => undefined);
    await telemetry.shutdown();
  }
}

void bootstrap();
