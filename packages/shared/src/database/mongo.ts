/**
 * @nexus/shared - MongoDB Connection Helper
 * Phase 3: MongoDB Atlas M0 Cluster Setup
 *
 * Provides pooled Mongoose connectivity, URI secret masking,
 * and graceful shutdown handling.
 */

import mongoose, { type ConnectOptions, type Connection, type Mongoose } from 'mongoose';

import { maskConnectionUri } from './uri';

export type { Connection as MongoConnection, Mongoose as MongooseInstance };

export const DEFAULT_MONGODB_DB_NAME = 'nexus';
export const DEFAULT_MAX_POOL_SIZE = 10;
export const DEFAULT_MIN_POOL_SIZE = 2;
export const DEFAULT_MAX_IDLE_TIME_MS = 60_000;
export const DEFAULT_SERVER_SELECTION_TIMEOUT_MS = 10_000;

export interface MongoLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface MongoConnectionConfig {
  readonly uri: string;
  readonly dbName?: string | undefined;
  readonly maxPoolSize?: number | undefined;
  readonly minPoolSize?: number | undefined;
  readonly maxIdleTimeMS?: number | undefined;
  readonly serverSelectionTimeoutMS?: number | undefined;
  readonly logger?: MongoLogger | undefined;
}

export type MongoConnectionState = 'disconnected' | 'connected' | 'connecting' | 'disconnecting';

const defaultLogger: MongoLogger = {
  info: (): void => undefined,
  warn: (message: string, meta?: Record<string, unknown>): void => {
    console.warn(JSON.stringify({ level: 'warn', message, ...meta }));
  },
  error: (message: string, meta?: Record<string, unknown>): void => {
    console.error(JSON.stringify({ level: 'error', message, ...meta }));
  },
};

const READY_STATE_MAP: Record<number, MongoConnectionState> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/**
 * Redact credentials from a MongoDB URI before logging or throwing errors.
 */
export function maskMongoUri(uri: string): string {
  return maskConnectionUri(uri);
}

/**
 * Validate and build Mongoose connection options with Atlas M0 pooling defaults.
 */
export function buildMongoConnectOptions(config: MongoConnectionConfig): ConnectOptions {
  const trimmedUri = config.uri.trim();
  if (trimmedUri.length === 0) {
    throw new Error('MONGODB_URI must be a non-empty connection string.');
  }

  if (!/^mongodb(\+srv)?:\/\//i.test(trimmedUri)) {
    throw new Error('MONGODB_URI must start with "mongodb://" or "mongodb+srv://".');
  }

  const params = new URLSearchParams(trimmedUri.split('?')[1] ?? '');
  for (const [name, value] of params) {
    if (
      ['tlsinsecure', 'tlsallowinvalidcertificates', 'tlsallowinvalidhostnames'].includes(
        name.toLowerCase()
      ) &&
      value.toLowerCase() === 'true'
    )
      throw new Error('MongoDB certificate verification cannot be disabled');
  }

  const maxPoolSize = config.maxPoolSize ?? DEFAULT_MAX_POOL_SIZE;
  const minPoolSize = config.minPoolSize ?? DEFAULT_MIN_POOL_SIZE;

  if (minPoolSize < 0 || maxPoolSize < 1 || minPoolSize > maxPoolSize) {
    throw new Error(
      `Invalid MongoDB pool configuration: minPoolSize (${minPoolSize}) must be <= maxPoolSize (${maxPoolSize}) and >= 0.`
    );
  }

  return {
    dbName: config.dbName ?? DEFAULT_MONGODB_DB_NAME,
    maxPoolSize,
    minPoolSize,
    maxIdleTimeMS: config.maxIdleTimeMS ?? DEFAULT_MAX_IDLE_TIME_MS,
    serverSelectionTimeoutMS:
      config.serverSelectionTimeoutMS ?? DEFAULT_SERVER_SELECTION_TIMEOUT_MS,
    tls: trimmedUri.startsWith('mongodb+srv://') || trimmedUri.includes('ssl=true'),
  };
}

/**
 * Read MongoDB configuration from environment variables safely.
 */
export function getMongoConfigFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env
): MongoConnectionConfig {
  const uri = env['MONGODB_URI']?.trim() ?? '';
  if (uri.length === 0) {
    throw new Error('Missing required environment variable: MONGODB_URI');
  }

  const dbName = env['MONGODB_DB_NAME']?.trim();

  return {
    uri,
    dbName: dbName !== undefined && dbName.length > 0 ? dbName : DEFAULT_MONGODB_DB_NAME,
    maxPoolSize: DEFAULT_MAX_POOL_SIZE,
    minPoolSize: DEFAULT_MIN_POOL_SIZE,
  };
}

/**
 * Map Mongoose numeric readyState to a readable state string.
 */
export function createMongooseInstance(): Mongoose {
  return new mongoose.Mongoose();
}

export function getMongoConnectionState(instance: Mongoose = mongoose): MongoConnectionState {
  return READY_STATE_MAP[instance.connection.readyState] ?? 'disconnected';
}

/**
 * Connect to MongoDB using Mongoose with Atlas-safe connection pooling.
 * Reuses an existing active connection if already connected.
 */
export async function connectMongo(
  config: MongoConnectionConfig,
  instance: Mongoose = mongoose
): Promise<Connection> {
  const logger = config.logger ?? defaultLogger;
  const options = buildMongoConnectOptions(config);

  if (instance.connection.readyState === 1) {
    logger.info('Reusing existing MongoDB connection', {
      dbName: options.dbName,
      uri: maskMongoUri(config.uri),
    });
    return instance.connection;
  }

  try {
    await instance.connect(config.uri, options);
    logger.info('Connected to MongoDB', {
      dbName: options.dbName,
      maxPoolSize: options.maxPoolSize,
      minPoolSize: options.minPoolSize,
      uri: maskMongoUri(config.uri),
    });
    return instance.connection;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('Failed to connect to MongoDB', {
      dbName: options.dbName,
      uri: maskMongoUri(config.uri),
      error: message,
    });
    throw new Error(`MongoDB connection failed (${maskMongoUri(config.uri)}): ${message}`);
  }
}

/**
 * Ping the active MongoDB connection to verify database responsiveness.
 */
export async function pingMongo(connection: Connection = mongoose.connection): Promise<boolean> {
  if (connection.readyState !== 1 || connection.db === undefined) {
    return false;
  }

  const result = await connection.db.admin().ping();
  return result['ok'] === 1;
}

/**
 * Gracefully close the MongoDB connection if connected or connecting.
 */
export async function disconnectMongo(
  instance: Mongoose = mongoose,
  logger: MongoLogger = defaultLogger
): Promise<void> {
  if (instance.connection.readyState === 0) {
    return;
  }

  await instance.disconnect();
  logger.info('Disconnected from MongoDB');
}

export type ShutdownSignal = 'SIGINT' | 'SIGTERM';

export interface ShutdownHandlerOptions {
  readonly signals?: readonly ShutdownSignal[] | undefined;
  readonly instance?: Mongoose | undefined;
  readonly logger?: MongoLogger | undefined;
  readonly exitProcess?: boolean | undefined;
}

/**
 * Register process signal handlers to close MongoDB connections gracefully on shutdown.
 * Returns a cleanup function that removes the registered listeners.
 */
export function registerMongoShutdownHandlers(options: ShutdownHandlerOptions = {}): () => void {
  const signals: readonly ShutdownSignal[] = options.signals ?? ['SIGINT', 'SIGTERM'];
  const instance = options.instance ?? mongoose;
  const logger = options.logger ?? defaultLogger;
  const exitProcess = options.exitProcess ?? false;

  let shuttingDown = false;
  const listeners = new Map<ShutdownSignal, () => void>();

  for (const signal of signals) {
    const handler = (): void => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;

      void disconnectMongo(instance, logger)
        .then((): void => {
          if (exitProcess) {
            process.exit(0);
          }
        })
        .catch((error: unknown): void => {
          const message = error instanceof Error ? error.message : String(error);
          logger.error('Error during MongoDB graceful shutdown', { signal, error: message });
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
