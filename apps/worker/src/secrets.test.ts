import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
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
