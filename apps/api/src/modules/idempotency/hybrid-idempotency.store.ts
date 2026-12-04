/**
 * @nexus/api - Hybrid Idempotency Store (Redis Primary + MongoDB Fallback + In-Memory Safety)
 * Phase 30: Idempotency Storage & Deduplication
 */

import { type OnModuleDestroy } from '@nestjs/common';

import {
  type DuplicatePreventedEvent,
  type IdempotencyMetrics,
  type IdempotencyRecord,
  type IdempotencyStore,
  InMemoryIdempotencyStore,
  type MongoConnectionConfig,
  type MongooseInstance,
  type RedisKeyValueClient,
  TcpRedisClient,
  connectMongo,
  createMongooseInstance,
  disconnectMongo,
  ensureNexusCollections,
  getMongoConfigFromEnv,
  getRedisConfigFromEnv,
} from '@nexus/shared';

interface MongoIdempotencyDocument {
  readonly partitionKey: string;
  readonly idempotencyKey: string;
  readonly organizationId: string;
  readonly actionType: string;
  readonly requestHash: string;
  readonly statusCode: number;
  readonly result: unknown;
  readonly createdAt: string;
  readonly expiresAt: Date | string;
}

export interface IdempotencyMongoCollection {
  findOne(filter: Readonly<Record<string, unknown>>): Promise<MongoIdempotencyDocument | null>;
  updateOne(
    filter: Readonly<Record<string, unknown>>,
    update: Readonly<Record<string, unknown>>,
    options: Readonly<{ upsert: boolean }>
  ): Promise<unknown>;
  deleteMany(
    filter: Readonly<Record<string, unknown>>
  ): Promise<{ readonly deletedCount?: number }>;
  countDocuments(filter?: Readonly<Record<string, unknown>>): Promise<number>;
}

export interface HybridIdempotencyStoreOptions {
  readonly redisClient?: RedisKeyValueClient | undefined;
  readonly mongoCollection?: IdempotencyMongoCollection | undefined;
  readonly mongoConfig?: MongoConnectionConfig | undefined;
  readonly fallbackStore?: IdempotencyStore | undefined;
  readonly onFallback?: ((reason: string) => void) | undefined;
}

function toRecordFromMongo(doc: MongoIdempotencyDocument): IdempotencyRecord {
  return {
    partitionKey: doc.partitionKey,
    idempotencyKey: doc.idempotencyKey,
    organizationId: doc.organizationId,
    actionType: doc.actionType,
    requestHash: doc.requestHash,
    statusCode: doc.statusCode,
    result: doc.result,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt instanceof Date ? doc.expiresAt.toISOString() : String(doc.expiresAt),
  };
}

export class HybridIdempotencyStore implements IdempotencyStore, OnModuleDestroy {
  private readonly redisClient: RedisKeyValueClient | undefined;
  private mongoCollection: IdempotencyMongoCollection | undefined;
  private readonly mongoConfig: MongoConnectionConfig | undefined;
  private readonly ownedMongoose: MongooseInstance | undefined;
  private readonly memoryFallback: IdempotencyStore;
  private readonly onFallback: ((reason: string) => void) | undefined;

  private readonly duplicates: DuplicatePreventedEvent[] = [];
  private activeBackend: 'redis' | 'mongodb' | 'memory';
  private hits = 0;
  private misses = 0;
  private stored = 0;
  private expirations = 0;
  private collisions = 0;
  private mongoInitPromise: Promise<IdempotencyMongoCollection | undefined> | null = null;
  private mongoDisabled = false;

  constructor(options: HybridIdempotencyStoreOptions = {}) {
    this.redisClient = options.redisClient;
    this.mongoCollection = options.mongoCollection;
    this.mongoConfig = options.mongoConfig;
    this.ownedMongoose = options.mongoConfig !== undefined ? createMongooseInstance() : undefined;
    this.memoryFallback = options.fallbackStore ?? new InMemoryIdempotencyStore();
    this.onFallback = options.onFallback;

    if (this.redisClient !== undefined) {
      this.activeBackend = 'redis';
    } else if (this.mongoCollection !== undefined || this.mongoConfig !== undefined) {
      this.activeBackend = 'mongodb';
    } else {
      this.activeBackend = 'memory';
    }
  }

  static fromEnvironment(
    env: Readonly<Record<string, string | undefined>> = process.env
  ): HybridIdempotencyStore {
    const redisConfig = getRedisConfigFromEnv(env);
    const redisClient = redisConfig !== undefined ? new TcpRedisClient(redisConfig) : undefined;

    let mongoConfig: MongoConnectionConfig | undefined;
    try {
      mongoConfig = getMongoConfigFromEnv(env);
    } catch {
      mongoConfig = undefined;
    }

    return new HybridIdempotencyStore({
      redisClient,
      mongoConfig,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async close(): Promise<void> {
    if (this.redisClient !== undefined) {
      await this.redisClient.close();
    }
    if (this.ownedMongoose !== undefined) {
      await disconnectMongo(this.ownedMongoose);
    }
  }

  private notifyFallback(reason: string): void {
    this.onFallback?.(reason);
  }

  private async resolveMongoCollection(): Promise<IdempotencyMongoCollection | undefined> {
    if (this.mongoCollection !== undefined) {
      return this.mongoCollection;
    }
    if (this.mongoDisabled || this.mongoConfig === undefined || this.ownedMongoose === undefined) {
      return undefined;
    }
    if (this.mongoInitPromise !== null) {
      return this.mongoInitPromise;
    }

    this.mongoInitPromise = (async (): Promise<IdempotencyMongoCollection | undefined> => {
      try {
        const connection = await connectMongo(
          this.mongoConfig as MongoConnectionConfig,
          this.ownedMongoose
        );
        await ensureNexusCollections(connection);
        if (connection.db === undefined) {
          this.mongoDisabled = true;
          return undefined;
        }
        const rawCollection =
          connection.db.collection<MongoIdempotencyDocument>('idempotency_keys');
        this.mongoCollection = {
          findOne: async (filter): Promise<MongoIdempotencyDocument | null> =>
            rawCollection.findOne(filter),
          updateOne: async (filter, update, opts): Promise<unknown> =>
            rawCollection.updateOne(filter, update, opts),
          deleteMany: async (filter): Promise<{ readonly deletedCount?: number }> =>
            rawCollection.deleteMany(filter),
          countDocuments: async (filter): Promise<number> =>
            rawCollection.countDocuments(filter ?? {}),
        };
        return this.mongoCollection;
      } catch (error: unknown) {
        this.mongoDisabled = true;
        this.notifyFallback(
          `MongoDB idempotency store unavailable: ${error instanceof Error ? error.message : String(error)}`
        );
        return undefined;
      }
    })();

    return this.mongoInitPromise;
  }

  async get(partitionKey: string): Promise<IdempotencyRecord | undefined> {
    if (this.redisClient !== undefined) {
      try {
        const raw = await this.redisClient.get(partitionKey);
        this.activeBackend = 'redis';
        if (raw !== null) {
          const parsed = JSON.parse(raw) as IdempotencyRecord;
          if (Date.parse(parsed.expiresAt) <= Date.now()) {
            await this.redisClient.del(partitionKey);
            this.expirations += 1;
            this.misses += 1;
            return undefined;
          }
          this.hits += 1;
          return parsed;
        }
        this.misses += 1;
        return undefined;
      } catch (error: unknown) {
        this.notifyFallback(
          `Redis GET failed, falling back: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    const mongo = await this.resolveMongoCollection();
    if (mongo !== undefined) {
      try {
        this.activeBackend = 'mongodb';
        const doc = await mongo.findOne({ partitionKey });
        if (doc === null) {
          this.misses += 1;
          return undefined;
        }
        const record = toRecordFromMongo(doc);
        if (Date.parse(record.expiresAt) <= Date.now()) {
          await mongo.deleteMany({ partitionKey });
          this.expirations += 1;
          this.misses += 1;
          return undefined;
        }
        this.hits += 1;
        return record;
      } catch (error: unknown) {
        this.notifyFallback(
          `MongoDB GET failed, falling back to memory: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    this.activeBackend = 'memory';
    const memRecord = await this.memoryFallback.get(partitionKey);
    if (memRecord === undefined) {
      this.misses += 1;
    } else {
      this.hits += 1;
    }
    return memRecord;
  }

  async set(record: IdempotencyRecord, ttlSeconds: number): Promise<void> {
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    const expiresAtDate = new Date(Date.now() + safeTtl * 1000);
    const normalizedRecord: IdempotencyRecord = {
      ...record,
      expiresAt: expiresAtDate.toISOString(),
    };

    if (this.redisClient !== undefined) {
      try {
        await this.redisClient.setEx(
          record.partitionKey,
          safeTtl,
          JSON.stringify(normalizedRecord)
        );
        this.activeBackend = 'redis';
        this.stored += 1;
        return;
      } catch (error: unknown) {
        this.notifyFallback(
          `Redis SET failed, falling back: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    const mongo = await this.resolveMongoCollection();
    if (mongo !== undefined) {
      try {
        this.activeBackend = 'mongodb';
        await mongo.updateOne(
          { partitionKey: record.partitionKey },
          {
            $set: {
              partitionKey: normalizedRecord.partitionKey,
              idempotencyKey: normalizedRecord.idempotencyKey,
              organizationId: normalizedRecord.organizationId,
              actionType: normalizedRecord.actionType,
              requestHash: normalizedRecord.requestHash,
              statusCode: normalizedRecord.statusCode,
              result: normalizedRecord.result,
              createdAt: normalizedRecord.createdAt,
              expiresAt: expiresAtDate,
            },
          },
          { upsert: true }
        );
        this.stored += 1;
        return;
      } catch (error: unknown) {
        this.notifyFallback(
          `MongoDB SET failed, falling back to memory: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    this.activeBackend = 'memory';
    await this.memoryFallback.set(normalizedRecord, safeTtl);
    this.stored += 1;
  }

  async deleteExpired(now: Date = new Date()): Promise<number> {
    let removed = 0;

    const mongo = await this.resolveMongoCollection();
    if (mongo !== undefined) {
      try {
        const result = await mongo.deleteMany({ expiresAt: { $lte: now } });
        removed += result.deletedCount ?? 0;
      } catch {
        // Fallback cleanup below still runs
      }
    }

    removed += await this.memoryFallback.deleteExpired(now);
    this.expirations += removed;
    return removed;
  }

  async recordDuplicateHit(event: DuplicatePreventedEvent): Promise<void> {
    this.duplicates.unshift(event);
    if (this.duplicates.length > 100) {
      this.duplicates.length = 100;
    }
    await this.memoryFallback.recordDuplicateHit(event);
  }

  async recordCollision(): Promise<void> {
    this.collisions += 1;
    await this.memoryFallback.recordCollision();
  }

  async listRecentDuplicates(
    organizationId: string,
    limit = 20
  ): Promise<readonly DuplicatePreventedEvent[]> {
    const safeLimit = Math.max(1, limit);
    return this.duplicates
      .filter((event) => event.organizationId === organizationId)
      .slice(0, safeLimit);
  }

  async getMetrics(): Promise<IdempotencyMetrics> {
    let activeCount = this.stored;
    const mongo = await this.resolveMongoCollection();
    if (mongo !== undefined && this.activeBackend === 'mongodb') {
      try {
        activeCount = await mongo.countDocuments({ expiresAt: { $gt: new Date() } });
      } catch {
        activeCount = this.stored;
      }
    } else if (this.activeBackend === 'memory') {
      const memMetrics = await this.memoryFallback.getMetrics();
      activeCount = memMetrics.stored;
    }

    return {
      backend: this.activeBackend,
      stored: activeCount,
      hits: this.hits,
      misses: this.misses,
      expirations: this.expirations,
      collisions: this.collisions,
    };
  }
}
