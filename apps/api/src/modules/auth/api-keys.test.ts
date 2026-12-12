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
