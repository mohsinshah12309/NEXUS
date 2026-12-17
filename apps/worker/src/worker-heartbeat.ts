/**
 * @nexus/worker - Worker Heartbeat Persistence Loop
 * Phase 142: Records periodic worker heartbeats in PostgreSQL so /health reports live worker availability
 */

import crypto from 'node:crypto';

import {
  type PostgresClientHandle,
  createPostgresClient,
  disconnectPostgres,
  getPostgresConfigFromEnv,
} from '@nexus/shared';

import { TEMPORAL_TASK_QUEUE } from './constants';

export const WORKER_HEARTBEAT_INTERVAL_MS = 15_000;
export const WORKER_HEARTBEAT_TTL_MS = 60_000;

export interface WorkerHeartbeatOptions {
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly workerId?: string | undefined;
  readonly taskQueue?: string | undefined;
  readonly intervalMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface WorkerHeartbeatHandle {
  readonly workerId: string;
  readonly enabled: boolean;
  stop(): Promise<void>;
}

export async function ensureWorkerHeartbeatTable(
  pool: PostgresClientHandle['pool']
): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS worker_heartbeats (
      worker_id TEXT PRIMARY KEY,
      task_queue TEXT NOT NULL,
      status TEXT NOT NULL,
      last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

export async function recordWorkerHeartbeat(
  pool: PostgresClientHandle['pool'],
  params: {
    readonly workerId: string;
    readonly taskQueue: string;
    readonly status: 'running' | 'stopped';
  }
): Promise<void> {
  await ensureWorkerHeartbeatTable(pool);
  await pool.query(
    `
      INSERT INTO worker_heartbeats (worker_id, task_queue, status, last_heartbeat_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (worker_id) DO UPDATE
        SET task_queue = EXCLUDED.task_queue,
            status = EXCLUDED.status,
            last_heartbeat_at = NOW()
    `,
    [params.workerId, params.taskQueue, params.status]
  );
}

/**
 * Start a non-blocking periodic PostgreSQL heartbeat loop for the running Temporal worker.
 */
export async function startWorkerHeartbeatLoop(
  options: WorkerHeartbeatOptions = {}
): Promise<WorkerHeartbeatHandle> {
  const env = options.env ?? process.env;
  const workerId =
    options.workerId ?? `nexus-worker-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  const taskQueue = options.taskQueue ?? env['TEMPORAL_TASK_QUEUE']?.trim() ?? TEMPORAL_TASK_QUEUE;
  const dbUrl = env['DATABASE_URL']?.trim() ?? '';

  if (dbUrl.length === 0) {
    return {
      workerId,
      enabled: false,
      stop: async (): Promise<void> => undefined,
    };
  }

  const pgClient = createPostgresClient({
    ...getPostgresConfigFromEnv(env, 'relational'),
    maxConnections: 2,
    minConnections: 0,
  });

  await recordWorkerHeartbeat(pgClient.pool, { workerId, taskQueue, status: 'running' }).catch(
    () => undefined
  );

  const intervalMs = options.intervalMs ?? WORKER_HEARTBEAT_INTERVAL_MS;
  const timer = setInterval(() => {
    void recordWorkerHeartbeat(pgClient.pool, { workerId, taskQueue, status: 'running' }).catch(
      () => undefined
    );
  }, intervalMs);
  timer.unref();

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) {
      return;
    }
    stopped = true;
    clearInterval(timer);
    await recordWorkerHeartbeat(pgClient.pool, { workerId, taskQueue, status: 'stopped' }).catch(
      () => undefined
    );
    await disconnectPostgres(pgClient.pool).catch(() => undefined);
  };

  options.signal?.addEventListener(
    'abort',
    () => {
      void stop();
    },
    { once: true }
  );

  return {
    workerId,
    enabled: true,
    stop,
  };
}
