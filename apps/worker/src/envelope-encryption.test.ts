import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { encryptSecret, decryptSecret, rotateSecret } from './activities/envelope-encryption';
import { runtimeSecrets } from './activities/secrets';

describe('envelope encryption', () => {
  it('authenticates ciphertext, context and key ID with randomized encryption', () => {
    const ring = { activeKeyId: 'v1', keys: { v1: randomBytes(32).toString('hex') } };
    const encrypted = encryptSecret('sensitive-token', '/private/one', ring);
    expect(JSON.stringify(encrypted)).not.toContain('sensitive-token');
    expect(decryptSecret(encrypted, '/private/one', ring)).toBe('sensitive-token');
    expect(encryptSecret('sensitive-token', '/private/one', ring)).not.toEqual(encrypted);
    expect(() => decryptSecret(encrypted, '/private/two', ring)).toThrow('DECRYPTION_FAILED');
    expect(() =>
      decryptSecret(
        { ...encrypted, payload: { ...encrypted.payload, tag: '00'.repeat(16) } },
        '/private/one',
        ring
      )
    ).toThrow('DECRYPTION_FAILED');
    expect(() => decryptSecret({ ...encrypted, keyId: 'missing' }, '/private/one', ring)).toThrow(
      'DECRYPTION_FAILED'
    );
  });
  it('rotates to a new master key and refuses retired keys', () => {
    const old = randomBytes(32).toString('hex'),
      current = randomBytes(32).toString('hex');
    const encrypted = encryptSecret('token', 'context', { activeKeyId: 'old', keys: { old } });
    const rotated = rotateSecret(encrypted, 'context', {
      activeKeyId: 'current',
      keys: { old, current },
    });
    expect(rotated.keyId).toBe('current');
    expect(decryptSecret(rotated, 'context', { activeKeyId: 'current', keys: { current } })).toBe(
      'token'
    );
    expect(() =>
      decryptSecret(encrypted, 'context', { activeKeyId: 'current', keys: { current } })
    ).toThrow('DECRYPTION_FAILED');
  });
  it('resolves an encrypted mounted secret through the actual runtime provider', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nexus-encrypted-'));
    try {
      const locator = join(directory, 'credential.json');
      const ring = { activeKeyId: 'v1', keys: { v1: randomBytes(32).toString('hex') } };
      await writeFile(locator, JSON.stringify(encryptSecret('runtime-secret', locator, ring)));
      const env = {
        NEXUS_SECRET_BINDINGS_JSON: JSON.stringify([
          { organizationId: 'one', reference: 'credential', provider: 'encrypted', locator },
        ]),
        NEXUS_ENCRYPTION_KEYS_JSON: JSON.stringify(ring),
      };
      expect(await runtimeSecrets(env).resolve('one', 'credential')).toBe('runtime-secret');
      env.NEXUS_ENCRYPTION_KEYS_JSON = '{}';
      await expect(runtimeSecrets(env).resolve('one', 'credential')).rejects.toThrow(
        'SECRET_UNAVAILABLE'
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
