import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';

import {
  ALL_PERMISSIONS,
  type AuthenticatedUser,
  type Permission,
  asUserId,
  asOrganizationId,
} from '@nexus/shared';

import type { AuthStore } from './auth.store';
import type { OidcStateExecutor } from './oidc-code.client';

export interface ApiKeyRecord {
  id: string;
  organizationId: string;
  userId: string;
  name: string;
  scopes: Permission[];
  expiresAt: number;
  createdAt: number;
  hash: string;
}
export type ApiKeyMetadata = Omit<ApiKeyRecord, 'hash'>;
export interface ApiKeysStore {
  insert(key: ApiKeyRecord): Promise<void>;
  find(hash: string): Promise<ApiKeyRecord | undefined>;
  list(organizationId: string): Promise<ApiKeyRecord[]>;
}
export class MemoryApiKeysStore implements ApiKeysStore {
  readonly keys = new Map<string, ApiKeyRecord>();
  async insert(key: ApiKeyRecord): Promise<void> {
    this.keys.set(key.hash, key);
  }
  async find(hash: string): Promise<ApiKeyRecord | undefined> {
    return this.keys.get(hash);
  }
  async list(org: string): Promise<ApiKeyRecord[]> {
    return [...this.keys.values()].filter((k) => k.organizationId === org);
  }
}
export class PostgresApiKeysStore implements ApiKeysStore {
  private ready: Promise<void> | undefined;
  constructor(private readonly sql: OidcStateExecutor) {}
  private async initialize(): Promise<void> {
    this.ready ??= this.sql
      .query(
        'CREATE TABLE IF NOT EXISTS api_access_keys (id uuid PRIMARY KEY, organization_id uuid NOT NULL, token_hash text UNIQUE NOT NULL, record jsonb NOT NULL)'
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }
  async insert(key: ApiKeyRecord): Promise<void> {
    await this.initialize();
    await this.sql.query('INSERT INTO api_access_keys VALUES ($1,$2,$3,$4)', [
      key.id,
      key.organizationId,
      key.hash,
      JSON.stringify(key),
    ]);
  }
  async find(hash: string): Promise<ApiKeyRecord | undefined> {
    await this.initialize();
    return (
      await this.sql.query<{ record: ApiKeyRecord }>(
        'SELECT record FROM api_access_keys WHERE token_hash=$1',
        [hash]
      )
    ).rows[0]?.record;
  }
  async list(org: string): Promise<ApiKeyRecord[]> {
    await this.initialize();
    return (
      await this.sql.query<{ record: ApiKeyRecord }>(
        'SELECT record FROM api_access_keys WHERE organization_id=$1 ORDER BY id LIMIT 1000',
        [org]
      )
    ).rows.map((r) => r.record);
  }
}
function metadata(key: ApiKeyRecord): ApiKeyMetadata {
  const { hash: _hash, ...result } = key;
  return result;
}
const Input = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(z.string()).min(1).max(ALL_PERMISSIONS.length),
    expiresInSeconds: z
      .number()
      .int()
      .min(60)
      .max(90 * 86400),
  })
  .strict();
export class ApiKeysService {
  constructor(
    private readonly store: ApiKeysStore,
    private readonly users: AuthStore,
    private readonly now: () => number = Date.now
  ) {}
  private async owner(userId: string, org: string): Promise<AuthenticatedUser> {
    const user = await this.users.findUserById(userId),
      member = await this.users.findExplicitOrganizationMembership(userId, org);
    if (user === undefined || user.deletedAt !== null || member?.role !== 'admin')
      throw new ForbiddenException('Active organization administrator required');
    return {
      userId: asUserId(user.id),
      organizationId: asOrganizationId(org),
      email: user.email,
      role: member.role,
    };
  }
  async issue(
    actor: AuthenticatedUser,
    raw: unknown
  ): Promise<{ key: string; metadata: ApiKeyMetadata }> {
    await this.owner(actor.userId, actor.organizationId);
    const parsed = Input.safeParse(raw);
    if (
      !parsed.success ||
      parsed.data.scopes.some((s) => !ALL_PERMISSIONS.includes(s as Permission))
    )
      throw new BadRequestException('Invalid API key name, scopes or expiry');
    const key = 'nexus_live_' + randomBytes(32).toString('base64url');
    const record: ApiKeyRecord = {
      id: randomUUID(),
      organizationId: actor.organizationId,
      userId: actor.userId,
      name: parsed.data.name,
      scopes: [...new Set(parsed.data.scopes)] as Permission[],
      createdAt: this.now(),
      expiresAt: this.now() + parsed.data.expiresInSeconds * 1000,
      hash: createHash('sha256').update(key).digest('hex'),
    };
    await this.store.insert(record);
    return { key, metadata: metadata(record) };
  }
  async list(actor: AuthenticatedUser): Promise<ApiKeyMetadata[]> {
    await this.owner(actor.userId, actor.organizationId);
    return (await this.store.list(actor.organizationId)).map(metadata);
  }
  async authenticate(
    key: string,
    required: readonly Permission[] | undefined,
    targetOrg?: string
  ): Promise<AuthenticatedUser> {
    if (!/^nexus_live_[A-Za-z0-9_-]{43}$/.test(key))
      throw new UnauthorizedException('Invalid API key');
    const record = await this.store.find(createHash('sha256').update(key).digest('hex'));
    if (record === undefined || record.expiresAt <= this.now())
      throw new UnauthorizedException('Invalid or expired API key');
    if (targetOrg !== undefined && targetOrg !== record.organizationId)
      throw new ForbiddenException('API key tenant mismatch');
    if (
      required === undefined ||
      required.length === 0 ||
      required.some((s) => !record.scopes.includes(s))
    )
      throw new ForbiddenException('API key scope denied');
    return this.owner(record.userId, record.organizationId);
  }
}
