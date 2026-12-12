import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

import { z } from 'zod';

export interface SecretProvider {
  resolve(locator: string): Promise<string>;
}
export class EnvironmentSecretProvider implements SecretProvider {
  constructor(private readonly env: Readonly<Record<string, string | undefined>>) {}
  async resolve(locator: string): Promise<string> {
    if (!/^[A-Z][A-Z0-9_]*$/.test(locator)) throw new Error('SECRET_UNAVAILABLE');
    const value = this.env[locator];
    if (value === undefined || value.trim() === '' || value.length > 65536)
      throw new Error('SECRET_UNAVAILABLE');
    return value;
  }
}
/** Operator-owned mounted secret files; no model input selects filesystem paths. */
export class FileSecretProvider implements SecretProvider {
  async resolve(locator: string): Promise<string> {
    if (!isAbsolute(locator)) throw new Error('SECRET_UNAVAILABLE');
    const handle = await open(locator, 'r');
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 65536) throw new Error('SECRET_UNAVAILABLE');
      const buffer = Buffer.alloc(65537);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead === 0 || bytesRead > 65536) throw new Error('SECRET_UNAVAILABLE');
      const value = buffer.subarray(0, bytesRead).toString('utf8').trim();
      if (value === '') throw new Error('SECRET_UNAVAILABLE');
      return value;
    } finally {
      await handle.close();
    }
  }
}
const Bindings = z
  .array(
    z
      .object({
        organizationId: z.string().min(1),
        reference: z.string().min(1),
        provider: z.string().min(1),
        locator: z.string().min(1),
      })
      .strict()
  )
  .max(1000);
export class SecretResolver {
  constructor(
    private readonly bindings: () => string,
    private readonly providers: Readonly<Record<string, SecretProvider>>
  ) {}
  async resolve(organizationId: string, reference: string): Promise<string> {
    try {
      const matches = Bindings.parse(JSON.parse(this.bindings()) as unknown).filter(
        (b) => b.organizationId === organizationId && b.reference === reference
      );
      const binding = matches[0];
      if (matches.length !== 1 || binding === undefined) throw new Error();
      const provider = this.providers[binding.provider];
      if (provider === undefined) throw new Error();
      const value = await provider.resolve(binding.locator);
      if (value.trim() === '' || value.length > 65536) throw new Error();
      return value;
    } catch {
      throw new Error('SECRET_UNAVAILABLE');
    }
  }
}
export function runtimeSecrets(env: Readonly<Record<string, string | undefined>>): SecretResolver {
  return new SecretResolver(() => env['NEXUS_SECRET_BINDINGS_JSON'] ?? '[]', {
    env: new EnvironmentSecretProvider(env),
    file: new FileSecretProvider(),
  });
}
export async function resolveToolCredential(
  env: Readonly<Record<string, string | undefined>>,
  org: string,
  mapping: { tokenEnv?: string | undefined; secretRef?: string | undefined }
): Promise<string> {
  if (mapping.secretRef !== undefined) return runtimeSecrets(env).resolve(org, mapping.secretRef);
  if (mapping.tokenEnv !== undefined)
    return new EnvironmentSecretProvider(env).resolve(mapping.tokenEnv);
  throw new Error('SECRET_UNAVAILABLE');
}
