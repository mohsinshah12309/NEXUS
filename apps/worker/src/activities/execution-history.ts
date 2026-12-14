/**
 * @nexus/worker - Durable Activity Execution, Idempotency, Heartbeats & History Persistence
 * Phase 19: Temporal Activity Registration
 */

import { ApplicationFailure, Context } from '@temporalio/activity';

import type { TokenUsage } from '@nexus/ai-core';
import {
  PostgresKnowledgeStore,
  PostgresQuotaStore,
  type QuotaStore,
  type PostgresClientHandle,
  type PostgresLogger,
  connectMongo,
  createPostgresClient,
  disconnectMongo,
  disconnectPostgres,
  getMongoConfigFromEnv,
  getPostgresConfigFromEnv,
  maskPostgresUri,
} from '@nexus/shared';

import { InMemoryUsageLedger, PostgresUsageLedger, type UsageLedger } from './llm-usage';
import {
  InMemoryOperationJournal,
  PostgresOperationJournal,
  fingerprintOperation,
  type OperationJournal,
} from './operation-journal';
import {
  PostgresRuntimePolicySource,
  type RuntimePolicySource,
} from './runtime-tool-authorization';

export { INCIDENT_ACTIVITY_RETRY_POLICY, INCIDENT_ACTIVITY_TIMEOUTS } from '../activity-policy';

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
  readonly quotaStore?: QuotaStore | undefined;
  readonly knowledgeStore?: PostgresKnowledgeStore | undefined;
  readonly usageLedger?: UsageLedger | undefined;
  readonly runtimePolicySource?: RuntimePolicySource | undefined;
  readonly operationJournal?: OperationJournal | undefined;
  findCompletedStep(
    executionId: string,
    idempotencyKey: string
  ): Promise<ExecutionStepHistoryRecord | undefined>;
  saveCompletedStep(record: ExecutionStepHistoryRecord): Promise<void>;
}

export class InMemoryExecutionHistoryStore implements ExecutionHistoryStore {
  readonly usageLedger = new InMemoryUsageLedger();
  readonly operationJournal = new InMemoryOperationJournal();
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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface PostgresQueryResult<TRow extends Record<string, unknown>> {
  readonly rows: readonly TRow[];
}

export interface PostgresQueryExecutor {
  query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    queryText: string,
    values?: unknown[]
  ): Promise<PostgresQueryResult<TRow>>;
}

export interface PostgresExecutionHistoryStoreOptions {
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly client?: PostgresClientHandle | undefined;
  readonly executor?: PostgresQueryExecutor | undefined;
  readonly logger?: PostgresLogger | undefined;
}

const defaultHistoryLogger: PostgresLogger = {
  info: (message: string, meta?: Record<string, unknown>): void => {
    // eslint-disable-next-line no-console
    console.info(JSON.stringify({ component: 'worker-history', level: 'info', message, ...meta }));
  },
  warn: (message: string, meta?: Record<string, unknown>): void => {
    // eslint-disable-next-line no-console
    console.warn(JSON.stringify({ component: 'worker-history', level: 'warn', message, ...meta }));
  },
  error: (message: string, meta?: Record<string, unknown>): void => {
    // eslint-disable-next-line no-console
    console.error(
      JSON.stringify({ component: 'worker-history', level: 'error', message, ...meta })
    );
  },
};

function normalizeDateToIso(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function parseOptionalTokenUsage(value: unknown): TokenUsage | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj['inputTokens'] === 'number' &&
    typeof obj['outputTokens'] === 'number' &&
    typeof obj['totalTokens'] === 'number'
  ) {
    return {
      inputTokens: obj['inputTokens'],
      outputTokens: obj['outputTokens'],
      totalTokens: obj['totalTokens'],
    };
  }
  return undefined;
}

function isUndefinedTableError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === '42P01';
}

/**
 * PostgreSQL-backed durable execution step & idempotency checkpoint store.
 * Persists completed activity checkpoints to `worker_execution_checkpoints` and mirrors
 * into `execution_steps` when the parent execution row exists in `executions`.
 */
export class PostgresExecutionHistoryStore implements ExecutionHistoryStore {
  readonly quotaStore = new PostgresQuotaStore(
    {
      query: async <TRow extends Record<string, unknown>>(
        query: string,
        values?: unknown[]
      ): Promise<PostgresQueryResult<TRow>> =>
        (await this.getExecutor()).query<TRow>(query, values),
    },
    () => JSON.parse(this.env['NEXUS_QUOTAS_JSON'] ?? '{}') as unknown
  );

  readonly knowledgeStore = new PostgresKnowledgeStore({
    query: async <TRow extends Record<string, unknown>>(
      query: string,
      values?: unknown[]
    ): Promise<PostgresQueryResult<TRow>> => (await this.getExecutor()).query<TRow>(query, values),
  });
  readonly usageLedger = new PostgresUsageLedger({
    query: async <TRow extends Record<string, unknown>>(
      query: string,
      values?: unknown[]
    ): Promise<PostgresQueryResult<TRow>> => (await this.getExecutor()).query<TRow>(query, values),
  });
  readonly runtimePolicySource = new PostgresRuntimePolicySource({
    query: async <TRow extends Record<string, unknown>>(
      query: string,
      values?: unknown[]
    ): Promise<PostgresQueryResult<TRow>> => (await this.getExecutor()).query<TRow>(query, values),
  });
  readonly operationJournal = new PostgresOperationJournal({
    query: async <TRow extends Record<string, unknown>>(
      query: string,
      values?: unknown[]
    ): Promise<PostgresQueryResult<TRow>> => (await this.getExecutor()).query<TRow>(query, values),
  });
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly logger: PostgresLogger;
  private readonly executorOverride: PostgresQueryExecutor | undefined;
  private readonly externalClient: PostgresClientHandle | undefined;
  private ownedClient: PostgresClientHandle | undefined;
  private schemaReadyPromise: Promise<void> | undefined;

  constructor(options: PostgresExecutionHistoryStoreOptions = {}) {
    this.env = options.env ?? process.env;
    this.logger = options.logger ?? defaultHistoryLogger;
    this.executorOverride = options.executor;
    this.externalClient = options.client;
  }

  private hasConfiguredDatabaseUrl(): boolean {
    return (this.env['DATABASE_URL']?.trim().length ?? 0) > 0;
  }

  private async getExecutor(): Promise<PostgresQueryExecutor> {
    if (this.executorOverride !== undefined) {
      return this.executorOverride;
    }

    const activeClient = this.externalClient ?? this.getOrCreateOwnedClient();
    return {
      query: <TRow extends Record<string, unknown> = Record<string, unknown>>(
        queryText: string,
        values?: unknown[]
      ): Promise<PostgresQueryResult<TRow>> => activeClient.pool.query<TRow>(queryText, values),
    };
  }

  private getOrCreateOwnedClient(): PostgresClientHandle {
    if (this.ownedClient === undefined || this.ownedClient.pool.ended) {
      const config = getPostgresConfigFromEnv(this.env, 'relational');
      this.ownedClient = createPostgresClient({
        ...config,
        logger: this.logger,
      });
    }
    return this.ownedClient;
  }

  private async ensureSchema(executor: PostgresQueryExecutor): Promise<void> {
    if (this.schemaReadyPromise === undefined) {
      this.schemaReadyPromise = (async (): Promise<void> => {
        await executor.query(`
          CREATE TABLE IF NOT EXISTS worker_execution_checkpoints (
            execution_id TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            organization_id TEXT NOT NULL,
            step_name TEXT NOT NULL,
            attempt INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'completed',
            result JSONB NOT NULL,
            token_usage JSONB,
            duration_ms INTEGER NOT NULL DEFAULT 0,
            completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (execution_id, idempotency_key)
          )
        `);
        await executor.query(`
          CREATE INDEX IF NOT EXISTS idx_worker_exec_checkpoints_org_exec
          ON worker_execution_checkpoints (organization_id, execution_id)
        `);
      })().catch((error: unknown) => {
        this.schemaReadyPromise = undefined;
        throw error;
      });
    }
    await this.schemaReadyPromise;
  }

  async findCompletedStep(
    executionId: string,
    idempotencyKey: string
  ): Promise<ExecutionStepHistoryRecord | undefined> {
    if (
      this.executorOverride === undefined &&
      this.externalClient === undefined &&
      !this.hasConfiguredDatabaseUrl()
    ) {
      return undefined;
    }

    const executor = await this.getExecutor();
    await this.ensureSchema(executor);

    const checkpointRows = await executor.query<{
      execution_id: string;
      organization_id: string;
      step_name: string;
      idempotency_key: string;
      attempt: number;
      result: unknown;
      token_usage: unknown;
      duration_ms: number;
      completed_at: unknown;
    }>(
      `SELECT execution_id, organization_id, step_name, idempotency_key, attempt, result, token_usage, duration_ms, completed_at
       FROM worker_execution_checkpoints
       WHERE execution_id = $1 AND idempotency_key = $2 AND status = 'completed'
       LIMIT 1`,
      [executionId, idempotencyKey]
    );

    const checkpoint = checkpointRows.rows[0];
    if (checkpoint !== undefined) {
      const tokenUsage = parseOptionalTokenUsage(checkpoint.token_usage);
      return {
        executionId: checkpoint.execution_id,
        organizationId: checkpoint.organization_id,
        stepName: checkpoint.step_name,
        idempotencyKey: checkpoint.idempotency_key,
        attempt: typeof checkpoint.attempt === 'number' ? checkpoint.attempt : 1,
        status: 'completed',
        result: checkpoint.result,
        ...(tokenUsage !== undefined ? { tokenUsage } : {}),
        durationMs: typeof checkpoint.duration_ms === 'number' ? checkpoint.duration_ms : 0,
        completedAt: normalizeDateToIso(checkpoint.completed_at),
      };
    }

    if (!UUID_REGEX.test(executionId)) {
      return undefined;
    }

    try {
      const stepRows = await executor.query<{
        execution_id: string;
        organization_id: string;
        step_name: string;
        output: unknown;
        duration_ms: number;
        retry_count: number;
        created_at: unknown;
      }>(
        `SELECT execution_id, organization_id, step_name, output, duration_ms, retry_count, created_at
         FROM execution_steps
         WHERE execution_id = $1::uuid
           AND status = 'completed'
           AND input->>'idempotencyKey' = $2
         ORDER BY created_at DESC
         LIMIT 1`,
        [executionId, idempotencyKey]
      );

      const step = stepRows.rows[0];
      if (step === undefined) {
        return undefined;
      }

      const outputObj =
        typeof step.output === 'object' && step.output !== null
          ? (step.output as Record<string, unknown>)
          : undefined;
      const result =
        outputObj !== undefined && 'result' in outputObj ? outputObj['result'] : step.output;
      const tokenUsage = parseOptionalTokenUsage(outputObj?.['tokenUsage']);

      return {
        executionId: step.execution_id,
        organizationId: step.organization_id,
        stepName: step.step_name,
        idempotencyKey,
        attempt: (typeof step.retry_count === 'number' ? step.retry_count : 0) + 1,
        status: 'completed',
        result,
        ...(tokenUsage !== undefined ? { tokenUsage } : {}),
        durationMs: typeof step.duration_ms === 'number' ? step.duration_ms : 0,
        completedAt: normalizeDateToIso(outputObj?.['completedAt'] ?? step.created_at),
      };
    } catch (error: unknown) {
      if (isUndefinedTableError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async saveCompletedStep(record: ExecutionStepHistoryRecord): Promise<void> {
    if (
      this.executorOverride === undefined &&
      this.externalClient === undefined &&
      !this.hasConfiguredDatabaseUrl()
    ) {
      return;
    }

    const executor = await this.getExecutor();
    await this.ensureSchema(executor);

    await executor.query(
      `INSERT INTO worker_execution_checkpoints (
        execution_id, organization_id, step_name, idempotency_key, attempt, status, result, token_usage, duration_ms, completed_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10::timestamptz)
      ON CONFLICT (execution_id, idempotency_key) DO NOTHING`,
      [
        record.executionId,
        record.organizationId,
        record.stepName,
        record.idempotencyKey,
        Math.max(1, Math.floor(record.attempt)),
        record.status,
        JSON.stringify(record.result ?? null),
        record.tokenUsage !== undefined ? JSON.stringify(record.tokenUsage) : null,
        Math.max(0, Math.floor(record.durationMs)),
        record.completedAt,
      ]
    );

    if (UUID_REGEX.test(record.executionId) && UUID_REGEX.test(record.organizationId)) {
      try {
        await executor.query(
          `INSERT INTO execution_steps (
            execution_id, organization_id, step_name, agent_id, tool_id, input, output, status, duration_ms, retry_count
          )
          SELECT $1::uuid, $2::uuid, $3, $4, $5, $6::jsonb, $7::jsonb, 'completed', $8, $9
          WHERE EXISTS (
            SELECT 1 FROM executions e
            WHERE e.id = $1::uuid AND e.organization_id = $2::uuid AND e.deleted_at IS NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM execution_steps s
            WHERE s.execution_id = $1::uuid
              AND s.organization_id = $2::uuid
              AND s.status = 'completed'
              AND s.input->>'idempotencyKey' = $10
          )`,
          [
            record.executionId,
            record.organizationId,
            record.stepName,
            `worker:${record.stepName}`,
            null,
            JSON.stringify({ idempotencyKey: record.idempotencyKey, attempt: record.attempt }),
            JSON.stringify({
              result: record.result,
              ...(record.tokenUsage !== undefined ? { tokenUsage: record.tokenUsage } : {}),
              completedAt: record.completedAt,
            }),
            Math.max(0, Math.floor(record.durationMs)),
            Math.max(0, Math.floor(record.attempt) - 1),
            record.idempotencyKey,
          ]
        );
      } catch (error: unknown) {
        if (!isUndefinedTableError(error)) {
          throw error;
        }
      }
    }
  }

  async close(): Promise<void> {
    if (this.ownedClient !== undefined) {
      await disconnectPostgres(this.ownedClient.pool, this.logger);
      this.ownedClient = undefined;
    }
  }
}

export interface CloseableExecutionHistoryStore extends ExecutionHistoryStore {
  close?(): Promise<void>;
}

/**
 * Select durable PostgreSQL step history persistence when DATABASE_URL is configured;
 * otherwise log clearly and fall back to InMemoryExecutionHistoryStore.
 */
export function createExecutionHistoryStoreFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
  logger: PostgresLogger = defaultHistoryLogger
): CloseableExecutionHistoryStore {
  const databaseUrl = env['DATABASE_URL']?.trim() ?? '';
  if (databaseUrl.length > 0) {
    logger.info('Using PostgresExecutionHistoryStore for durable worker checkpoints', {
      databaseUrl: maskPostgresUri(databaseUrl),
    });
    return new PostgresExecutionHistoryStore({ env, logger });
  }

  logger.warn(
    'DATABASE_URL is not configured; using InMemoryExecutionHistoryStore (completed steps will not persist across worker restarts)'
  );
  return new InMemoryExecutionHistoryStore();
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
  readonly sideEffectInput?: unknown;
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
 * Replay persisted results. Mutating activities reserve a durable operation before
 * executing; ambiguous attempts require reconciliation, never automatic takeover.
 */
export async function executeIdempotentActivity<TResult>(
  options: IdempotentActivityRunOptions<TResult>
): Promise<{
  readonly result: TResult;
  readonly reusedCachedResult: boolean;
  readonly tokenUsage?: TokenUsage | undefined;
}> {
  const journal = options.historyStore.operationJournal;
  const identity = {
    organizationId: options.organizationId,
    executionId: options.executionId,
    idempotencyKey: options.idempotencyKey,
    fingerprint: fingerprintOperation(options.sideEffectInput ?? null),
  };
  let owner: string | undefined;
  if (options.sideEffectInput !== undefined) {
    if (journal === undefined) {
      throw ApplicationFailure.nonRetryable(
        'Mutating activity requires an operation journal',
        'NexusJournalRequired'
      );
    }
    const claim = await journal.claim(identity);
    if (claim.state === 'in_doubt') {
      throw ApplicationFailure.nonRetryable(
        'Operation is active or its outcome is unknown; reconcile before resuming',
        'NexusOperationInDoubt'
      );
    }
    if (claim.state === 'completed') {
      if (claim.record.organizationId !== options.organizationId) {
        throw ApplicationFailure.nonRetryable(
          'Checkpoint tenant mismatch',
          'NexusCheckpointScopeMismatch'
        );
      }
      // Repair a checkpoint write interrupted after the journal commit.
      await options.historyStore.saveCompletedStep(claim.record);
      return {
        result: claim.record.result as TResult,
        reusedCachedResult: true,
        ...(claim.record.tokenUsage !== undefined ? { tokenUsage: claim.record.tokenUsage } : {}),
      };
    }
    owner = claim.owner;
  }

  const existing = await options.historyStore.findCompletedStep(
    options.executionId,
    options.idempotencyKey
  );
  if (existing !== undefined) {
    if (existing.organizationId !== options.organizationId) {
      throw ApplicationFailure.nonRetryable(
        'Checkpoint tenant mismatch',
        'NexusCheckpointScopeMismatch'
      );
    }
    if (owner !== undefined && journal !== undefined)
      await journal.complete(identity, owner, existing);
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
  const record: ExecutionStepHistoryRecord = {
    executionId: options.executionId,
    organizationId: options.organizationId,
    stepName: options.stepName,
    idempotencyKey: options.idempotencyKey,
    attempt: getCurrentTemporalAttempt(),
    status: 'completed',
    result: outcome.result,
    ...(outcome.tokenUsage !== undefined ? { tokenUsage: outcome.tokenUsage } : {}),
    durationMs: Math.max(0, Date.now() - startedAt),
    completedAt: new Date().toISOString(),
  };
  // The journal is the canonical recovery record for mutating activities.
  if (owner !== undefined && journal !== undefined) await journal.complete(identity, owner, record);
  await options.historyStore.saveCompletedStep(record);
  return {
    result: outcome.result,
    reusedCachedResult: false,
    ...(outcome.tokenUsage !== undefined ? { tokenUsage: outcome.tokenUsage } : {}),
  };
}
