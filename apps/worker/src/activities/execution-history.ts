/**
 * @nexus/worker - Durable Activity Execution, Idempotency, Heartbeats & History Persistence
 * Phase 19: Temporal Activity Registration
 */

import { Context } from '@temporalio/activity';

import type { TokenUsage } from '@nexus/ai-core';
import { connectMongo, disconnectMongo, getMongoConfigFromEnv } from '@nexus/shared';

export const INCIDENT_ACTIVITY_RETRY_POLICY = {
  maximumAttempts: 5,
  initialInterval: '1s',
  backoffCoefficient: 2,
} as const;

export const INCIDENT_ACTIVITY_TIMEOUTS = {
  startToCloseTimeout: '30s',
  scheduleToCloseTimeout: '5m',
  heartbeatTimeout: '60s',
} as const;

export interface ExecutionStepHistoryRecord {
  readonly executionId: string;
  readonly organizationId: string;
  readonly stepName: string;
  readonly idempotencyKey: string;
  readonly attempt: number;
  readonly status: 'completed';
  readonly result: unknown;
  readonly tokenUsage?: TokenUsage | undefined;
  readonly durationMs: number;
  readonly completedAt: string;
}

export interface ExecutionHistoryStore {
  findCompletedStep(
    executionId: string,
    idempotencyKey: string
  ): Promise<ExecutionStepHistoryRecord | undefined>;
  saveCompletedStep(record: ExecutionStepHistoryRecord): Promise<void>;
}

export class InMemoryExecutionHistoryStore implements ExecutionHistoryStore {
  readonly records = new Map<string, ExecutionStepHistoryRecord>();

  private key(executionId: string, idempotencyKey: string): string {
    return `${executionId}:${idempotencyKey}`;
  }

  async findCompletedStep(
    executionId: string,
    idempotencyKey: string
  ): Promise<ExecutionStepHistoryRecord | undefined> {
    return this.records.get(this.key(executionId, idempotencyKey));
  }

  async saveCompletedStep(record: ExecutionStepHistoryRecord): Promise<void> {
    this.records.set(this.key(record.executionId, record.idempotencyKey), record);
  }
}

export class MongoExecutionHistoryStore implements ExecutionHistoryStore {
  constructor(private readonly env: Readonly<Record<string, string | undefined>> = process.env) {}

  private async withCollection<T>(
    fn: (collection: {
      findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>;
      updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options: { upsert: boolean }
      ): Promise<unknown>;
    }) => Promise<T>
  ): Promise<T> {
    const config = getMongoConfigFromEnv(this.env);
    const connection = await connectMongo(config);
    try {
      const db = connection.db;
      if (db === undefined) {
        throw new Error('MongoDB connection missing active database handle');
      }
      return await fn(db.collection('execution_steps'));
    } finally {
      await disconnectMongo().catch(() => undefined);
    }
  }

  async findCompletedStep(
    executionId: string,
    idempotencyKey: string
  ): Promise<ExecutionStepHistoryRecord | undefined> {
    const rawUri = this.env['MONGODB_URI']?.trim() ?? '';
    if (rawUri.length === 0) {
      return undefined;
    }

    const doc = await this.withCollection((col) =>
      col.findOne({ executionId, idempotencyKey, status: 'completed' })
    );
    if (doc === null) {
      return undefined;
    }

    return {
      executionId: String(doc['executionId']),
      organizationId: String(doc['organizationId']),
      stepName: String(doc['stepName']),
      idempotencyKey: String(doc['idempotencyKey']),
      attempt: typeof doc['attempt'] === 'number' ? doc['attempt'] : 1,
      status: 'completed',
      result: doc['result'],
      ...(doc['tokenUsage'] !== undefined ? { tokenUsage: doc['tokenUsage'] as TokenUsage } : {}),
      durationMs: typeof doc['durationMs'] === 'number' ? doc['durationMs'] : 0,
      completedAt:
        typeof doc['completedAt'] === 'string' ? doc['completedAt'] : new Date().toISOString(),
    };
  }

  async saveCompletedStep(record: ExecutionStepHistoryRecord): Promise<void> {
    const rawUri = this.env['MONGODB_URI']?.trim() ?? '';
    if (rawUri.length === 0) {
      return;
    }

    await this.withCollection((col) =>
      col.updateOne(
        {
          organizationId: record.organizationId,
          executionId: record.executionId,
          stepName: record.stepName,
        },
        {
          $setOnInsert: {
            ...record,
            createdAt: new Date(),
          },
        },
        { upsert: true }
      )
    );
  }
}

function defaultTemporalHeartbeat(detail: unknown): void {
  try {
    Context.current().heartbeat(detail);
  } catch {
    // No-op when executed outside Temporal activity worker context (e.g., direct unit tests)
  }
}

function getCurrentTemporalAttempt(): number {
  try {
    return Context.current().info.attempt;
  } catch {
    return 1;
  }
}

export interface HeartbeatRunOptions<T> {
  readonly heartbeatIntervalMs?: number | undefined;
  readonly heartbeatFn?: ((detail: unknown) => void) | undefined;
  readonly stepName: string;
  readonly work: (emitHeartbeat: (detail?: unknown) => void) => Promise<T>;
}

/**
 * Emit periodic activity heartbeats while long-running work executes to prevent Temporal heartbeat timeouts.
 */
export async function runWithHeartbeats<T>(options: HeartbeatRunOptions<T>): Promise<T> {
  const intervalMs = Math.max(10, options.heartbeatIntervalMs ?? 10_000);
  const beat = options.heartbeatFn ?? defaultTemporalHeartbeat;
  let seq = 0;

  const emitHeartbeat = (detail?: unknown): void => {
    seq += 1;
    beat(detail ?? { stepName: options.stepName, heartbeatSeq: seq });
  };

  emitHeartbeat({ stepName: options.stepName, phase: 'started', heartbeatSeq: seq });
  const timer = setInterval(() => {
    emitHeartbeat();
  }, intervalMs);

  try {
    return await options.work(emitHeartbeat);
  } finally {
    clearInterval(timer);
  }
}

export interface IdempotentActivityRunOptions<TResult> {
  readonly executionId: string;
  readonly organizationId: string;
  readonly stepName: string;
  readonly idempotencyKey: string;
  readonly historyStore: ExecutionHistoryStore;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly heartbeatFn?: ((detail: unknown) => void) | undefined;
  readonly execute: (
    emitHeartbeat: (detail?: unknown) => void
  ) => Promise<{ readonly result: TResult; readonly tokenUsage?: TokenUsage | undefined }>;
}

/**
 * Guarantee idempotent execution (same executionId + idempotencyKey returns cached persisted result),
 * send heartbeats for long-running work, and record completion into execution history.
 */
export async function executeIdempotentActivity<TResult>(
  options: IdempotentActivityRunOptions<TResult>
): Promise<{
  readonly result: TResult;
  readonly reusedCachedResult: boolean;
  readonly tokenUsage?: TokenUsage | undefined;
}> {
  const existing = await options.historyStore.findCompletedStep(
    options.executionId,
    options.idempotencyKey
  );
  if (existing !== undefined) {
    return {
      result: existing.result as TResult,
      reusedCachedResult: true,
      ...(existing.tokenUsage !== undefined ? { tokenUsage: existing.tokenUsage } : {}),
    };
  }

  const startedAt = Date.now();
  const outcome = await runWithHeartbeats({
    stepName: options.stepName,
    heartbeatIntervalMs: options.heartbeatIntervalMs,
    heartbeatFn: options.heartbeatFn,
    work: options.execute,
  });
  const durationMs = Math.max(0, Date.now() - startedAt);

  await options.historyStore.saveCompletedStep({
    executionId: options.executionId,
    organizationId: options.organizationId,
    stepName: options.stepName,
    idempotencyKey: options.idempotencyKey,
    attempt: getCurrentTemporalAttempt(),
    status: 'completed',
    result: outcome.result,
    ...(outcome.tokenUsage !== undefined ? { tokenUsage: outcome.tokenUsage } : {}),
    durationMs,
    completedAt: new Date().toISOString(),
  });

  return {
    result: outcome.result,
    reusedCachedResult: false,
    ...(outcome.tokenUsage !== undefined ? { tokenUsage: outcome.tokenUsage } : {}),
  };
}
