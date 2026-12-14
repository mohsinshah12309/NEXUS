/**
 * @nexus/shared - PostgreSQL Connection & Migration Helper
 * Phase 4: PostgreSQL Setup for Temporal & Relational Data
 *
 * Provides pooled node-postgres + Drizzle ORM connectivity,
 * pgvector support, SQL migration execution, and graceful shutdown.
 */

import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool, PoolClient, PoolConfig } from 'pg';

import { BoundedPostgresPool } from './bounded-pool';
import { relationalSchema } from './schema';
import { maskConnectionUri } from './uri';

export const DEFAULT_PG_MAX_CONNECTIONS = 20;
export const DEFAULT_PG_MIN_CONNECTIONS = 2;
export const DEFAULT_PG_IDLE_TIMEOUT_MS = 60_000;
export const DEFAULT_PG_CONNECT_TIMEOUT_MS = 10_000;
export const DEFAULT_PG_RELATIONAL_DB = 'nexus_relational';
export const DEFAULT_PG_TEMPORAL_DB = 'nexus_temporal';

export type NexusPgDatabase = NodePgDatabase<typeof relationalSchema>;

export interface PostgresLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface PostgresConnectionConfig {
  readonly connectionString: string;
  readonly maxPending?: number | undefined;
  readonly maxConnections?: number | undefined;
  readonly minConnections?: number | undefined;
  readonly idleTimeoutMillis?: number | undefined;
  readonly connectionTimeoutMillis?: number | undefined;
  readonly ssl?: boolean | undefined;
  readonly sslCa?: string | undefined;
  readonly logger?: PostgresLogger | undefined;
}

export interface PostgresClientHandle {
  readonly pool: Pool;
  readonly db: NexusPgDatabase;
}

const defaultLogger: PostgresLogger = {
  info: (): void => undefined,
  warn: (message: string, meta?: Record<string, unknown>): void => {
    console.warn(JSON.stringify({ level: 'warn', message, ...meta }));
  },
  error: (message: string, meta?: Record<string, unknown>): void => {
    console.error(JSON.stringify({ level: 'error', message, ...meta }));
  },
};

/**
 * Redact credentials from a PostgreSQL connection string before logging.
 */
export function maskPostgresUri(uri: string): string {
  return maskConnectionUri(uri);
}

/**
 * Determine whether TLS should be enabled for a PostgreSQL connection string.
 */
export function shouldUsePostgresSsl(uri: string, explicitSsl?: boolean): boolean {
  if (explicitSsl !== undefined) {
    return explicitSsl;
  }

  const parsed = new URL(uri);
  const mode = parsed.searchParams.get('sslmode');
  return (
    (mode !== null && mode !== 'disable') ||
    parsed.searchParams.get('ssl') === 'true' ||
    parsed.hostname.endsWith('.supabase.co') ||
    parsed.hostname.endsWith('.neon.tech')
  );
}

/**
 * Validate and construct node-postgres PoolConfig with max_connections=20 default.
 */
export function buildPostgresPoolConfig(config: PostgresConnectionConfig): PoolConfig {
  const trimmed = config.connectionString.trim();
  if (trimmed.length === 0) {
    throw new Error('DATABASE_URL must be a non-empty connection string.');
  }

  if (!/^postgres(?:ql)?:\/\//i.test(trimmed)) {
    throw new Error('DATABASE_URL must start with "postgres://" or "postgresql://".');
  }

  const max = config.maxConnections ?? DEFAULT_PG_MAX_CONNECTIONS;
  const min = config.minConnections ?? DEFAULT_PG_MIN_CONNECTIONS;

  if (min < 0 || max < 1 || min > max) {
    throw new Error(
      `Invalid PostgreSQL pool configuration: minConnections (${min}) must be <= maxConnections (${max}) and >= 0.`
    );
  }

  const useSsl = shouldUsePostgresSsl(trimmed, config.ssl);
  const url = new URL(trimmed);
  for (const name of ['sslcert', 'sslkey', 'sslrootcert']) {
    if (url.searchParams.has(name))
      throw new Error('Use explicit PostgreSQL TLS configuration instead of URI certificate paths');
  }
  // pg-connection-string can replace the entire ssl object. Remove its TLS switches after resolving policy.
  for (const name of ['sslmode', 'ssl', 'uselibpqcompat']) url.searchParams.delete(name);

  return {
    connectionString: url.toString(),
    max,
    min,
    idleTimeoutMillis: config.idleTimeoutMillis ?? DEFAULT_PG_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: config.connectionTimeoutMillis ?? DEFAULT_PG_CONNECT_TIMEOUT_MS,
    ...(useSsl
      ? {
          ssl: {
            rejectUnauthorized: true,
            ...(config.sslCa === undefined ? {} : { ca: config.sslCa }),
          },
        }
      : {}),
  };
}

/**
 * Read PostgreSQL configuration from environment variables safely.
 */
export function getPostgresConfigFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
  target: 'relational' | 'temporal' = 'relational'
): PostgresConnectionConfig {
  const envKey = target === 'temporal' ? 'TEMPORAL_DATABASE_URL' : 'DATABASE_URL';
  const connectionString = env[envKey]?.trim() ?? '';

  if (connectionString.length === 0) {
    throw new Error(`Missing required environment variable: ${envKey}`);
  }

  const maxRaw = env['PG_MAX_CONNECTIONS']?.trim();
  const parsedMax =
    maxRaw !== undefined && maxRaw.length > 0 ? Number.parseInt(maxRaw, 10) : undefined;
  if (parsedMax !== undefined && Number.isNaN(parsedMax)) {
    throw new Error(`Invalid PG_MAX_CONNECTIONS value: "${maxRaw ?? ''}"`);
  }

  const maxPending = Number(env['PG_MAX_PENDING'] ?? '40');
  if (!Number.isSafeInteger(maxPending) || maxPending < 0 || maxPending > 10000)
    throw new Error('Invalid PG_MAX_PENDING value');
  const sslRaw = env['PG_SSL']?.trim().toLowerCase();
  if (sslRaw !== undefined && !['true', 'false', ''].includes(sslRaw))
    throw new Error('Invalid PG_SSL value');
  const explicitSsl = sslRaw === 'true' ? true : sslRaw === 'false' ? false : undefined;

  const hostname = new URL(connectionString).hostname;
  if (
    env['NODE_ENV'] === 'production' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(hostname) &&
    !shouldUsePostgresSsl(connectionString, explicitSsl)
  )
    throw new Error('Remote production PostgreSQL requires verified TLS');

  return {
    connectionString,
    maxConnections: parsedMax ?? DEFAULT_PG_MAX_CONNECTIONS,
    maxPending,
    minConnections: DEFAULT_PG_MIN_CONNECTIONS,
    ssl: explicitSsl,
    sslCa: env['PG_SSL_CA_PEM'],
  };
}

/**
 * Create a pooled PostgreSQL client and Drizzle ORM instance.
 */
export function createPostgresClient(config: PostgresConnectionConfig): PostgresClientHandle {
  const logger = config.logger ?? defaultLogger;
  const poolConfig = buildPostgresPoolConfig(config);
  const pool = new BoundedPostgresPool(poolConfig, config.maxPending ?? 40);

  pool.on('error', (error: Error): void => {
    logger.error('Unexpected PostgreSQL pool error', {
      uri: maskPostgresUri(config.connectionString),
      error: error.message,
    });
  });

  const db = drizzle(pool, { schema: relationalSchema });
  logger.info('Initialized PostgreSQL pool', {
    maxConnections: poolConfig.max,
    uri: maskPostgresUri(config.connectionString),
  });

  return { pool, db };
}

/**
 * Execute a lightweight query to verify PostgreSQL connectivity.
 */
export async function pingPostgres(pool: Pool): Promise<boolean> {
  const result = await pool.query<{ ok: number }>('SELECT 1 AS ok');
  return result.rows[0]?.ok === 1;
}

/**
 * Enable pgvector extension if available on the PostgreSQL server.
 */
export async function enablePgVector(pool: Pool): Promise<boolean> {
  try {
    await pool.query('CREATE EXTENSION IF NOT EXISTS vector');
    return true;
  } catch {
    return false;
  }
}

const MIGRATION_ADVISORY_LOCK_ID = 784512011;

interface ConnectablePgPool {
  connect(): Promise<PoolClient>;
}

/**
 * Run Drizzle SQL migrations from the specified migrations directory.
 * Serialized with a PostgreSQL advisory lock when backed by a connectable Pool.
 */
export async function runPostgresMigrations(
  db: NexusPgDatabase,
  migrationsFolder: string
): Promise<void> {
  const rawClient = (db as unknown as { readonly $client?: unknown }).$client;
  if (
    typeof rawClient === 'object' &&
    rawClient !== null &&
    typeof (rawClient as Partial<ConnectablePgPool>).connect === 'function'
  ) {
    const client = await (rawClient as ConnectablePgPool).connect();
    try {
      await client.query(`SELECT pg_advisory_lock(${MIGRATION_ADVISORY_LOCK_ID})`);
      try {
        const clientDb = drizzle(client, { schema: relationalSchema });
        await migrate(clientDb, { migrationsFolder });
      } finally {
        await client
          .query(`SELECT pg_advisory_unlock(${MIGRATION_ADVISORY_LOCK_ID})`)
          .catch(() => undefined);
      }
    } finally {
      client.release();
    }
    return;
  }

  await migrate(db, { migrationsFolder });
}

/**
 * Close the PostgreSQL connection pool gracefully.
 */
export async function disconnectPostgres(
  pool: Pool,
  logger: PostgresLogger = defaultLogger
): Promise<void> {
  if (pool.ended) {
    return;
  }

  await pool.end();
  logger.info('Disconnected from PostgreSQL');
}

export type PostgresShutdownSignal = 'SIGINT' | 'SIGTERM';

export interface PostgresShutdownOptions {
  readonly signals?: readonly PostgresShutdownSignal[] | undefined;
  readonly logger?: PostgresLogger | undefined;
  readonly exitProcess?: boolean | undefined;
}

/**
 * Register process signal handlers to close a PostgreSQL pool on shutdown.
 * Returns a cleanup function that removes the registered listeners.
 */
export function registerPostgresShutdownHandlers(
  pool: Pool,
  options: PostgresShutdownOptions = {}
): () => void {
  const signals: readonly PostgresShutdownSignal[] = options.signals ?? ['SIGINT', 'SIGTERM'];
  const logger = options.logger ?? defaultLogger;
  const exitProcess = options.exitProcess ?? false;

  let shuttingDown = false;
  const listeners = new Map<PostgresShutdownSignal, () => void>();

  for (const signal of signals) {
    const handler = (): void => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;

      void disconnectPostgres(pool, logger)
        .then((): void => {
          if (exitProcess) {
            process.exit(0);
          }
        })
        .catch((error: unknown): void => {
          const message = error instanceof Error ? error.message : String(error);
          logger.error('Error during PostgreSQL graceful shutdown', { signal, error: message });
          if (exitProcess) {
            process.exit(1);
          }
        });
    };

    listeners.set(signal, handler);
    process.once(signal, handler);
  }

  return (): void => {
    for (const [signal, handler] of listeners.entries()) {
      process.removeListener(signal, handler);
    }
  };
}
