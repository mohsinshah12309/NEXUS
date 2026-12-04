/**
 * @nexus/worker - Standalone Temporal Worker Process Entrypoint
 * Phase 18: Temporal Worker Initialization
 */

import path from 'node:path';

import { config as loadEnv } from 'dotenv';

import { runWorkerWithReconnect } from './worker';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

async function bootstrap(): Promise<void> {
  const abortController = new AbortController();

  const stop = (): void => {
    abortController.abort();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  await runWorkerWithReconnect({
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
}

void bootstrap();
