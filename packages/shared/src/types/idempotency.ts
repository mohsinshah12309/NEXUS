/**
 * @nexus/shared - Idempotency Key Generation, Store Contract & Deduplication Helper
 * Phase 29: Idempotency Key Implementation
 */

import crypto from 'node:crypto';

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
export const DEFAULT_IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const DEFAULT_IDEMPOTENCY_BUCKET_MS = 60_000;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface IdempotencyRecord {
  readonly partitionKey: string;
  readonly idempotencyKey: string;
  readonly organizationId: string;
  readonly actionType: string;
  readonly requestHash: string;
  readonly statusCode: number;
  readonly result: unknown;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface IdempotencyMetrics {
  readonly backend: 'redis' | 'mongodb' | 'memory';
  readonly stored: number;
  readonly hits: number;
  readonly misses: number;
  readonly expirations: number;
  readonly collisions: number;
}

export interface DuplicatePreventedEvent {
  readonly organizationId: string;
  readonly idempotencyKey: string;
  readonly actionType: string;
  readonly detectedAt: string;
}

export interface IdempotencyStore {
  get(partitionKey: string): Promise<IdempotencyRecord | undefined>;
  set(record: IdempotencyRecord, ttlSeconds: number): Promise<void>;
  deleteExpired(now?: Date): Promise<number>;
  getMetrics(): Promise<IdempotencyMetrics>;
  listRecentDuplicates(
    organizationId: string,
    limit?: number
  ): Promise<readonly DuplicatePreventedEvent[]>;
  recordDuplicateHit(event: DuplicatePreventedEvent): Promise<void>;
  recordCollision(): Promise<void>;
}

/**
 * Validate RFC 4122 UUID format for client-supplied Idempotency-Key headers.
 */
export function isValidIdempotencyKeyUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

/**
 * Generate a deterministic UUIDv5-formatted idempotency key from
 * organizationId + actionType + resourceId + timestamp bucket.
 */
export function generateIdempotencyKey(input: {
  readonly organizationId: string;
  readonly actionType: string;
  readonly resourceId: string;
  readonly timestampMs?: number | undefined;
  readonly bucketMs?: number | undefined;
}): string {
  const bucketSize = Math.max(1, input.bucketMs ?? DEFAULT_IDEMPOTENCY_BUCKET_MS);
  const ts = input.timestampMs ?? Date.now();
  const bucket = Math.floor(ts / bucketSize);
  const canonical = `${input.organizationId.trim()}|${input.actionType.trim()}|${input.resourceId.trim()}|${bucket}`;
  const hashBytes = crypto.createHash('sha256').update(canonical).digest();

  const bytes = Buffer.from(hashBytes.subarray(0, 16));
  const b6 = bytes[6] ?? 0;
  const b8 = bytes[8] ?? 0;
  bytes[6] = (b6 & 0x0f) | 0x50; // version 5 bitmask
  bytes[8] = (b8 & 0x3f) | 0x80; // variant RFC 4122

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (typeof value === 'object' && value !== null) {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      const prop = obj[key];
      if (prop !== undefined) {
        sorted[key] = canonicalizeValue(prop);
      }
    }
    return sorted;
  }
  return value;
}

export function hashIdempotentPayload(payload: unknown): string {
  const canonical = JSON.stringify(canonicalizeValue(payload)) ?? 'null';
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function buildIdempotencyPartitionKey(
  organizationId: string,
  actionType: string,
  idempotencyKey: string
): string {
  const normalizedKey = idempotencyKey.trim().toLowerCase();
  const digest = crypto
    .createHash('sha256')
    .update(`${organizationId.trim()}:${actionType.trim()}:${normalizedKey}`)
    .digest('hex');
  const shard = digest.slice(0, 8);
  return `nexus:idem:${organizationId.trim()}:${shard}:${digest}`;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly store = new Map<string, IdempotencyRecord>();
  private readonly duplicates: DuplicatePreventedEvent[] = [];
  private hits = 0;
  private misses = 0;
  private expirations = 0;
  private collisions = 0;

  async get(partitionKey: string): Promise<IdempotencyRecord | undefined> {
    const existing = this.store.get(partitionKey);
    if (existing === undefined) {
      this.misses += 1;
      return undefined;
    }
    if (Date.parse(existing.expiresAt) <= Date.now()) {
      this.store.delete(partitionKey);
      this.expirations += 1;
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    return existing;
  }

  async set(record: IdempotencyRecord, ttlSeconds: number): Promise<void> {
    const expiresAt = new Date(Date.now() + Math.max(1, ttlSeconds) * 1000).toISOString();
    this.store.set(record.partitionKey, {
      ...record,
      expiresAt,
    });
  }

  async deleteExpired(now: Date = new Date()): Promise<number> {
    const nowMs = now.getTime();
    let removed = 0;
    for (const [key, item] of this.store.entries()) {
      if (Date.parse(item.expiresAt) <= nowMs) {
        this.store.delete(key);
        this.expirations += 1;
        removed += 1;
      }
    }
    return removed;
  }

  async recordDuplicateHit(event: DuplicatePreventedEvent): Promise<void> {
    this.duplicates.unshift(event);
    if (this.duplicates.length > 100) {
      this.duplicates.length = 100;
    }
  }

  async recordCollision(): Promise<void> {
    this.collisions += 1;
  }

  async getMetrics(): Promise<IdempotencyMetrics> {
    return {
      backend: 'memory',
      stored: this.store.size,
      hits: this.hits,
      misses: this.misses,
      expirations: this.expirations,
      collisions: this.collisions,
    };
  }

  async listRecentDuplicates(
    organizationId: string,
    limit = 20
  ): Promise<readonly DuplicatePreventedEvent[]> {
    return this.duplicates.filter((item) => item.organizationId === organizationId).slice(0, limit);
  }
}

export async function executeWithIdempotency<T>(params: {
  readonly store: IdempotencyStore;
  readonly organizationId: string;
  readonly actionType: string;
  readonly idempotencyKey: string;
  readonly requestPayload: unknown;
  readonly ttlSeconds?: number | undefined;
  readonly execute: () => Promise<T>;
}): Promise<{ readonly result: T; readonly deduplicated: boolean }> {
  if (!isValidIdempotencyKeyUuid(params.idempotencyKey)) {
    throw new Error(`Invalid idempotencyKey "${params.idempotencyKey}": must be a valid UUID`);
  }

  const partitionKey = buildIdempotencyPartitionKey(
    params.organizationId,
    params.actionType,
    params.idempotencyKey
  );
  const requestHash = hashIdempotentPayload(params.requestPayload);
  const existing = await params.store.get(partitionKey);

  if (existing !== undefined) {
    if (existing.requestHash !== requestHash) {
      await params.store.recordCollision();
      throw new Error(
        `Idempotency conflict: key "${params.idempotencyKey}" already used with a different payload`
      );
    }

    await params.store.recordDuplicateHit({
      organizationId: params.organizationId,
      idempotencyKey: params.idempotencyKey,
      actionType: params.actionType,
      detectedAt: new Date().toISOString(),
    });
    return {
      result: existing.result as T,
      deduplicated: true,
    };
  }

  const result = await params.execute();
  const ttlSeconds = params.ttlSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SECONDS;
  const now = new Date();
  await params.store.set(
    {
      partitionKey,
      idempotencyKey: params.idempotencyKey,
      organizationId: params.organizationId,
      actionType: params.actionType,
      requestHash,
      statusCode: 200,
      result,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000).toISOString(),
    },
    ttlSeconds
  );

  return { result, deduplicated: false };
}
