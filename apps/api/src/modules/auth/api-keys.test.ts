import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { asUserId, asOrganizationId, type AuthenticatedUser } from '@nexus/shared';

import { ApiKeysService, MemoryApiKeysStore } from './api-keys.service';
import type { AuthStore } from './auth.store';

function fixture(): {
  service: ApiKeysService;
  store: MemoryApiKeysStore;
  actor: AuthenticatedUser;
  expire(): void;
  disable(): void;
} {
  const actor: AuthenticatedUser = {
    userId: asUserId(randomUUID()),
    organizationId: asOrganizationId(randomUUID()),
    email: 'admin@example.test',
    role: 'admin',
  };
  let active = true,
    now = Date.now();
  const users = {
    findUserById: vi.fn(async () =>
      active ? { id: actor.userId, email: actor.email, deletedAt: null } : undefined
    ),
    findExplicitOrganizationMembership: vi.fn(async () => ({
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: 'admin',
    })),
  } as unknown as AuthStore;
  const store = new MemoryApiKeysStore();
  return {
    actor,
    store,
    service: new ApiKeysService(store, users, () => now),
    expire: (): void => {
      now += 61000;
    },
    disable: (): void => {
      active = false;
    },
  };
}
const input = { name: 'CI reader', scopes: ['executions:read'], expiresInSeconds: 60 };
describe('API key lifecycle', () => {
  it('rotates once, preserves scopes and revokes both old and new keys independently', async () => {
    const f = fixture(),
      original = await f.service.issue(f.actor, { ...input, expiresInSeconds: 3600 });
    const rotated = await f.service.rotate(f.actor, original.metadata.id, 60);
    expect(rotated.key).not.toBe(original.key);
    expect(rotated.metadata.scopes).toEqual(original.metadata.scopes);
    await expect(f.service.authenticate(original.key, ['executions:read'])).resolves.toBeDefined();
    await expect(f.service.rotate(f.actor, original.metadata.id, 60)).rejects.toThrow('already');
    f.expire();
    await expect(f.service.authenticate(original.key, ['executions:read'])).rejects.toThrow(
      'expired'
    );
    await expect(f.service.authenticate(rotated.key, ['executions:read'])).resolves.toBeDefined();
    expect(await f.service.revoke(f.actor, rotated.metadata.id)).toEqual({ revoked: true });
    await expect(f.service.authenticate(rotated.key, ['executions:read'])).rejects.toThrow(
      'Invalid'
    );
    expect(await f.service.revoke(f.actor, rotated.metadata.id)).toEqual({ revoked: false });
    expect(
      (await f.service.list(f.actor)).find((k) => k.id === original.metadata.id)?.events
    ).toEqual([expect.objectContaining({ action: 'rotated', actor: f.actor.userId })]);
  });
  it('rejects excessive overlap and cannot revoke another tenant key', async () => {
    const f = fixture(),
      original = await f.service.issue(f.actor, input);
    await expect(f.service.rotate(f.actor, original.metadata.id, 3601)).rejects.toThrow('Invalid');
    expect(
      await f.store.change(randomUUID(), original.metadata.id, f.actor.userId, Date.now(), 0)
    ).toBe(false);
  });
});
describe('API key issuance and scope enforcement', () => {
  it('returns a random key once and persists/lists only metadata and a hash', async () => {
    const f = fixture(),
      issued = await f.service.issue(f.actor, input);
    expect(issued.key).toMatch(/^nexus_live_[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify([...f.store.keys.values()])).not.toContain(issued.key);
    expect(await f.service.list(f.actor)).toEqual([issued.metadata]);
    expect(issued.metadata).not.toHaveProperty('hash');
    expect((await f.service.issue(f.actor, input)).key).not.toBe(issued.key);
  });
  it('enforces tenant, scopes, expiry and current owner status', async () => {
    const f = fixture(),
      { key } = await f.service.issue(f.actor, input);
    expect(await f.service.authenticate(key, ['executions:read'])).toEqual(f.actor);
    await expect(f.service.authenticate(key, ['executions:write'])).rejects.toThrow('scope');
    await expect(f.service.authenticate(key, undefined)).rejects.toThrow('scope');
    await expect(f.service.authenticate(key, [])).rejects.toThrow('scope');
    await expect(f.service.authenticate(key, ['executions:read'], randomUUID())).rejects.toThrow(
      'tenant'
    );
    f.disable();
    await expect(f.service.authenticate(key, ['executions:read'])).rejects.toThrow('administrator');
    f.expire();
    await expect(f.service.authenticate(key, ['executions:read'])).rejects.toThrow('expired');
  });
  it('rejects invalid scope/expiry and unknown secrets, and fails closed on store errors', async () => {
    const f = fixture();
    for (const bad of [
      { ...input, scopes: ['*'] },
      { ...input, expiresInSeconds: 0 },
      { ...input, scopes: [] },
      { ...input, role: 'admin' },
    ])
      await expect(f.service.issue(f.actor, bad)).rejects.toThrow('Invalid');
    await expect(f.service.authenticate('bad', ['executions:read'])).rejects.toThrow('Invalid');
    const { key } = await f.service.issue(f.actor, input);
    vi.spyOn(f.store, 'find').mockRejectedValue(new Error('offline'));
    await expect(f.service.authenticate(key, ['executions:read'])).rejects.toThrow('offline');
  });
});
