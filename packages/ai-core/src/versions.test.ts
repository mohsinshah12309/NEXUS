import { expect, it, vi } from 'vitest';

import { VersionedLLMProvider, versionHash } from './index';
it('pins immutable prompt versions and rolls back without replacing current evidence', async () => {
  const baseline = 'Baseline policy',
    old = 'Earlier policy',
    newer = 'New policy';
  const versions = [old, newer].map((text) => ({ version: versionHash(text), text }));
  const complete = vi.fn().mockResolvedValue({ content: 'ok' }),
    provider = { name: 'fixture', generate: vi.fn(), complete };
  const invoke = async (text: string): Promise<unknown> =>
    new VersionedLLMProvider(
      provider,
      JSON.stringify({ versions, active: { [versionHash(baseline)]: versionHash(text) } })
    ).complete({ systemPrompt: baseline, prompt: 'current evidence', config: { maxTokens: 100 } });
  await invoke(newer);
  expect(complete.mock.calls[0]?.[0]).toMatchObject({
    systemPrompt: newer,
    prompt: 'current evidence',
    versions: {
      promptVersion: versionHash(newer),
      contextVersion: versionHash('current evidence'),
    },
  });
  await invoke(old);
  expect(complete.mock.calls[1]?.[0]).toMatchObject({
    systemPrompt: old,
    prompt: 'current evidence',
  });
  expect(
    () =>
      new VersionedLLMProvider(
        provider,
        JSON.stringify({ versions: [{ version: versionHash(old), text: newer }], active: {} })
      )
  ).toThrow('immutable');
  expect(
    () =>
      new VersionedLLMProvider(
        provider,
        JSON.stringify({ versions: [], active: { [versionHash(baseline)]: versionHash(old) } })
      )
  ).toThrow('Unknown');
});
