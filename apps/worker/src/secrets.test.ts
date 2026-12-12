import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FileLeaseSecretProvider,
  EnvironmentSecretProvider,
  FileSecretProvider,
  SecretResolver,
  resolveToolCredential,
} from './activities/secrets';

describe('runtime secret providers', () => {
  it('resolves references within a tenant and rejects missing, ambiguous and unknown providers', async () => {
    const binding = {
      organizationId: 'one',
      reference: 'logs',
      provider: 'env',
      locator: 'LOG_TOKEN',
    };
    let bindings = [binding];
    const resolver = new SecretResolver(() => JSON.stringify(bindings), {
      env: new EnvironmentSecretProvider({ LOG_TOKEN: 'fixture-secret' }),
    });
    expect(await resolver.resolve('one', 'logs')).toBe('fixture-secret');
    await expect(resolver.resolve('two', 'logs')).rejects.toThrow('SECRET_UNAVAILABLE');
    bindings = [binding, binding];
    await expect(resolver.resolve('one', 'logs')).rejects.toThrow('SECRET_UNAVAILABLE');
    bindings = [{ ...binding, provider: 'missing' }];
    await expect(resolver.resolve('one', 'logs')).rejects.toThrow('SECRET_UNAVAILABLE');
  });
  it('reads bounded mounted secrets at invocation time and never exposes raw provider errors', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nexus-secrets-'));
    try {
      const path = join(directory, 'token');
      await writeFile(path, 'first');
      const provider = new FileSecretProvider();
      expect(await provider.resolve(path)).toBe('first');
      await writeFile(path, 'second');
      expect(await provider.resolve(path)).toBe('second');
      await writeFile(path, 'x'.repeat(65537));
      await expect(provider.resolve(path)).rejects.toThrow('SECRET_UNAVAILABLE');
      const resolver = new SecretResolver(
        () =>
          JSON.stringify([
            {
              organizationId: 'one',
              reference: 'logs',
              provider: 'file',
              locator: join(directory, 'private-name'),
            },
          ]),
        { file: provider }
      );
      await expect(resolver.resolve('one', 'logs')).rejects.toThrow(/^SECRET_UNAVAILABLE$/);
      await expect(provider.resolve('relative-path')).rejects.toThrow('SECRET_UNAVAILABLE');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it('preserves legacy operator mappings but never falls back from a missing scoped reference', async () => {
    expect(await resolveToolCredential({ TOKEN: 'legacy' }, 'one', { tokenEnv: 'TOKEN' })).toBe(
      'legacy'
    );
    await expect(
      resolveToolCredential({ TOKEN: 'legacy' }, 'one', { secretRef: 'missing', tokenEnv: 'TOKEN' })
    ).rejects.toThrow('SECRET_UNAVAILABLE');
    await expect(resolveToolCredential({}, 'one', {})).rejects.toThrow('SECRET_UNAVAILABLE');
  });
});

describe('credential lease rotation', () => {
  it('observes renewal and rotation without restart, and rejects expired/revoked leases', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nexus-leases-'));
    try {
      const path = join(directory, 'lease.json');
      let now = Date.now();
      const provider = new FileLeaseSecretProvider(new FileSecretProvider(), () => now);
      const lease = { version: '1', value: 'first-secret', expiresAt: now + 10000, revoked: false };
      await writeFile(path, JSON.stringify(lease));
      expect(await provider.resolve(path)).toBe('first-secret');
      now += 6000;
      await expect(provider.resolve(path)).rejects.toThrow('SECRET_LEASE_UNAVAILABLE');
      await writeFile(path, JSON.stringify({ ...lease, expiresAt: now + 10000 }));
      expect(await provider.resolve(path)).toBe('first-secret');
      await writeFile(
        path,
        JSON.stringify({ ...lease, version: '2', value: 'rotated-secret', expiresAt: now + 10000 })
      );
      expect(await provider.resolve(path)).toBe('rotated-secret');
      await writeFile(path, JSON.stringify({ ...lease, revoked: true, expiresAt: now + 10000 }));
      await expect(provider.resolve(path)).rejects.toThrow('SECRET_LEASE_UNAVAILABLE');
      await writeFile(path, 'partial-replacement');
      await expect(provider.resolve(path)).rejects.toThrow('SECRET_LEASE_UNAVAILABLE');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
