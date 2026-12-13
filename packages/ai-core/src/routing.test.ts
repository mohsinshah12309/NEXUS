import { expect, it, vi } from 'vitest';

import { PolicyRoutedProvider, createLLMProviderFromEnv, type LLMProvider } from './index';
const local = {
  provider: 'ollama',
  model: 'qwen2.5-coder:7b',
  capabilities: ['text', 'json'],
  residency: 'local',
  contextTokens: 4096,
  maxOutputTokens: 1000,
  latencyMs: 200,
  inputUsdPerMillion: 0,
  outputUsdPerMillion: 0,
};
const cloud = {
  ...local,
  provider: 'openrouter',
  model: 'openrouter/free',
  residency: 'global',
  latencyMs: 100,
};
function fixture(): LLMProvider {
  return {
    name: 'ollama',
    generate: vi.fn(),
    complete: vi.fn().mockResolvedValue({ content: 'ok' }),
  };
}
it('honors local residency even when a cloud route declares lower latency and ignores caller model overrides', async () => {
  const a = fixture(),
    b = fixture();
  const provider = new PolicyRoutedProvider(
    JSON.stringify({ routes: [cloud, local], residency: 'local' }),
    new Map([
      ['ollama', a],
      ['openrouter', b],
    ])
  );
  await provider.complete({ prompt: 'hello', config: { model: 'gpt-4o' } });
  expect(a.complete).toHaveBeenCalledWith(
    expect.objectContaining({ config: expect.objectContaining({ model: local.model }) })
  );
  expect(b.complete).not.toHaveBeenCalled();
});
it('selects lower declared latency among eligible free models and fails closed on capability, context and latency misses', async () => {
  const a = fixture(),
    b = fixture();
  const provider = new PolicyRoutedProvider(
    JSON.stringify({ routes: [local, cloud], residency: 'global' }),
    new Map([
      ['ollama', a],
      ['openrouter', b],
    ])
  );
  await provider.complete({ prompt: 'hello' });
  expect(b.complete).toHaveBeenCalledOnce();
  expect(() => provider.stream({ prompt: 'hello' })).toThrow('No free model');
  await expect(provider.complete({ prompt: 'x'.repeat(20000) })).rejects.toThrow('No free model');
  const strict = new PolicyRoutedProvider(
    JSON.stringify({ routes: [local], maxLatencyMs: 50 }),
    new Map([['ollama', a]])
  );
  await expect(strict.complete({ prompt: 'hello' })).rejects.toThrow('No free model');
});
it('rejects priced, duplicate, unavailable and falsely local cloud routes at startup', () => {
  for (const routes of [
    [{ ...local, inputUsdPerMillion: 1 }],
    [local, local],
    [cloud],
    [{ ...cloud, residency: 'local' }],
  ])
    expect(
      () => new PolicyRoutedProvider(JSON.stringify({ routes }), new Map([['ollama', fixture()]]))
    ).toThrow();
  expect(() =>
    createLLMProviderFromEnv({ LLM_ROUTING_POLICY_JSON: JSON.stringify({ routes: [cloud] }) })
  ).toThrow('unavailable');
  expect(
    createLLMProviderFromEnv({ LLM_ROUTING_POLICY_JSON: JSON.stringify({ routes: [local] }) })
  ).toBeInstanceOf(PolicyRoutedProvider);
});
