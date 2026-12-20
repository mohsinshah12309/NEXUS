/**
 * @nexus/worker - Temporal Worker Connection, Namespace Setup & Exponential Reconnect
 * Phase 18: Temporal Worker Initialization
 */

import fs from 'node:fs';
import path from 'node:path';

import { Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';

import { temporalTlsOptions } from '@nexus/shared';

import { createRuntimeIncidentActivities } from './activities/incident.activities';
import { workerCapacity } from './capacity';
import { DEFAULT_TEMPORAL_ADDRESS, TEMPORAL_NAMESPACE, TEMPORAL_TASK_QUEUE } from './constants';

export interface TemporalWorkerConfig {
  readonly address: string;
  readonly namespace: string;
  readonly taskQueue: string;
}

export interface RunningTemporalWorker {
  readonly worker: Worker;
  readonly connection: NativeConnection;
  readonly config: TemporalWorkerConfig;
  readonly runPromise: Promise<void>;
  shutdown(): Promise<void>;
}

export interface ReconnectLoopOptions {
  readonly config?: Partial<TemporalWorkerConfig> | undefined;
  readonly activities?: Record<string, (...args: never[]) => Promise<unknown>> | undefined;
  readonly baseDelayMs?: number | undefined;
  readonly maxDelayMs?: number | undefined;
  readonly maxReconnectAttempts?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly createWorker?:
    ((config: TemporalWorkerConfig) => Promise<RunningTemporalWorker>) | undefined;
  readonly delayFn?: ((ms: number) => Promise<void>) | undefined;
  readonly onConnected?: ((worker: RunningTemporalWorker, attempt: number) => void) | undefined;
  readonly onReconnectScheduled?:
    ((attempt: number, delayMs: number, error: Error) => void) | undefined;
}

const DEFAULT_BASE_RECONNECT_MS = 1000;
const DEFAULT_MAX_RECONNECT_MS = 30000;
const DEFAULT_RETENTION_SECONDS = 7 * 24 * 60 * 60;

type RegisterNamespaceRetention = NonNullable<
  Parameters<
    Connection['workflowService']['registerNamespace']
  >[0]['workflowExecutionRetentionPeriod']
>;

const NAMESPACE_RETENTION_PERIOD: RegisterNamespaceRetention = {
  seconds: DEFAULT_RETENTION_SECONDS as unknown as NonNullable<
    RegisterNamespaceRetention['seconds']
  >,
};

function pickNonEmpty(
  first: string | undefined,
  second: string | undefined,
  fallback: string
): string {
  const a = first?.trim() ?? '';
  if (a.length > 0) {
    return a;
  }
  const b = second?.trim() ?? '';
  if (b.length > 0) {
    return b;
  }
  return fallback;
}

/**
 * Parse Temporal address, namespace, and task queue configuration from environment variables.
 */
export function resolveTemporalConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  overrides?: Partial<TemporalWorkerConfig>
): TemporalWorkerConfig {
  return {
    address: pickNonEmpty(overrides?.address, env['TEMPORAL_ADDRESS'], DEFAULT_TEMPORAL_ADDRESS),
    namespace: pickNonEmpty(overrides?.namespace, env['TEMPORAL_NAMESPACE'], TEMPORAL_NAMESPACE),
    taskQueue: pickNonEmpty(overrides?.taskQueue, env['TEMPORAL_TASK_QUEUE'], TEMPORAL_TASK_QUEUE),
  };
}

/**
 * Compute bounded exponential backoff delay for Temporal worker reconnect attempts.
 */
export function computeReconnectDelayMs(
  attempt: number,
  baseDelayMs = DEFAULT_BASE_RECONNECT_MS,
  maxDelayMs = DEFAULT_MAX_RECONNECT_MS
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const rawDelay = baseDelayMs * 2 ** (safeAttempt - 1);
  return Math.min(maxDelayMs, rawDelay);
}

function isNamespaceAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return code === 6 || message.includes('already exists');
}

function isNamespaceNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  return code === 5 || message.includes('not found');
}

/**
 * Ensure the configured Temporal namespace exists on the target cluster.
 */
export async function ensureTemporalNamespace(
  address: string,
  namespace = TEMPORAL_NAMESPACE
): Promise<void> {
  const connection = await Connection.connect({ address, ...temporalTlsOptions(address) });
  try {
    try {
      await connection.workflowService.describeNamespace({ namespace });
      return;
    } catch (error: unknown) {
      if (!isNamespaceNotFoundError(error)) {
        throw error;
      }
    }

    try {
      await connection.workflowService.registerNamespace({
        namespace,
        workflowExecutionRetentionPeriod: NAMESPACE_RETENTION_PERIOD,
      });
    } catch (error: unknown) {
      if (!isNamespaceAlreadyExistsError(error)) {
        throw error;
      }
    }
  } finally {
    await connection.close().catch(() => undefined);
  }
}

/**
 * Locate compiled or TS workflow bundle entrypoint for Temporal's Webpack worker bundler.
 */
export function resolveWorkflowsPath(baseDir = __dirname): string {
  const compiledJs = path.resolve(baseDir, 'workflows', 'incident-investigation.workflow.js');
  if (fs.existsSync(compiledJs)) {
    return compiledJs;
  }
  const sourceTs = path.resolve(baseDir, 'workflows', 'incident-investigation.workflow.ts');
  if (fs.existsSync(sourceTs)) {
    return sourceTs;
  }
  throw new Error(
    `Cannot locate IncidentInvestigationWorkflow entrypoint in ${path.resolve(baseDir, 'workflows')}`
  );
}

/**
 * Connect to Temporal server, ensure namespace registration, and start polling on the task queue.
 */
export async function connectAndStartWorker(
  config: TemporalWorkerConfig = resolveTemporalConfig(),
  activities: Record<
    string,
    (...args: never[]) => Promise<unknown>
  > = createRuntimeIncidentActivities() as Record<string, (...args: never[]) => Promise<unknown>>
): Promise<RunningTemporalWorker> {
  await ensureTemporalNamespace(config.address, config.namespace);
  const connection = await NativeConnection.connect({
    address: config.address,
    ...temporalTlsOptions(config.address),
  });

  let worker: Worker;
  try {
    worker = await Worker.create({
      ...workerCapacity(),
      connection,
      namespace: config.namespace,
      taskQueue: config.taskQueue,
      ...(process.env['NEXUS_WORKFLOW_BUNDLE'] === 'true'
        ? { workflowBundle: { codePath: path.resolve(__dirname, 'incident.bundle.js') } }
        : { workflowsPath: resolveWorkflowsPath() }),
      activities,
    });
  } catch (error: unknown) {
    await connection.close().catch(() => undefined);
    throw error;
  }

  let closed = false;
  const runPromise = worker.run().finally(() => {
    if (!closed) {
      closed = true;
      void connection.close().catch(() => undefined);
    }
  });

  const shutdown = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      worker.shutdown();
    } catch {
      // ignore if worker has already entered STOPPED state
    }
    await runPromise.catch(() => undefined);
    await connection.close().catch(() => undefined);
  };

  return {
    worker,
    connection,
    config,
    runPromise,
    shutdown,
  };
}

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Supervise Temporal worker startup and execution with exponential backoff reconnects.
 */
export async function runWorkerWithReconnect(options: ReconnectLoopOptions = {}): Promise<void> {
  const config = resolveTemporalConfig(process.env, options.config);
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_RECONNECT_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_RECONNECT_MS;
  const maxAttempts = options.maxReconnectAttempts ?? Number.POSITIVE_INFINITY;
  const factory =
    options.createWorker ??
    ((cfg: TemporalWorkerConfig): Promise<RunningTemporalWorker> =>
      connectAndStartWorker(cfg, options.activities));
  const wait = options.delayFn ?? defaultDelay;

  let attempt = 0;
  let activeWorker: RunningTemporalWorker | undefined;

  const onAbort = (): void => {
    if (activeWorker !== undefined) {
      void activeWorker.shutdown();
    }
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });

  const isAborted = (): boolean => options.signal?.aborted === true;

  try {
    while (!isAborted()) {
      attempt += 1;
      try {
        activeWorker = await factory(config);
        options.onConnected?.(activeWorker, attempt);
        attempt = 0;
        await activeWorker.runPromise;
        activeWorker = undefined;
        if (isAborted()) {
          return;
        }
      } catch (error: unknown) {
        activeWorker = undefined;
        if (isAborted()) {
          return;
        }
        const err = error instanceof Error ? error : new Error(String(error));
        if (attempt >= maxAttempts) {
          throw err;
        }
        const delayMs = computeReconnectDelayMs(attempt, baseDelayMs, maxDelayMs);
        options.onReconnectScheduled?.(attempt, delayMs, err);
        await wait(delayMs);
      }
    }
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    if (activeWorker !== undefined) {
      await activeWorker.shutdown();
    }
  }
}
