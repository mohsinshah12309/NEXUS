import { expect, it, vi } from 'vitest';

import {
  CircuitBreakingProvider,
  createLLMProviderFromEnv,
  LLMGatewayError,
  ResilientLLMProvider,
} from './index';
it('configured gateways stop admitting provider attempts while open', async () => {
  const complete = vi.fn().mockRejectedValue(new LLMGatewayError('unavailable', true));
  const provider = createLLMProviderFromEnv({ LLM_PROVIDER: 'ollama' }, (base) => ({
    ...base,
    name: base.name,
    generate: vi.fn(),
    complete,
  }));
  for (let i = 0; i < 4; i++)
    await expect(provider.generate('hello')).rejects.toMatchObject({ code: 'unavailable' });
  expect(complete).toHaveBeenCalledTimes(3);
});
it('preserves typed fallback and does not trip on policy or authentication failures', async () => {
  const primary = vi.fn().mockRejectedValue(new LLMGatewayError('timeout', true)),
    secondary = vi.fn().mockResolvedValue({ content: 'ok', provider: 'fallback' });
  const circuit = new CircuitBreakingProvider(
    { name: 'primary', generate: vi.fn(), complete: primary },
    { threshold: 1 }
  );
  const fallback = new ResilientLLMProvider([
    circuit,
    { name: 'fallback', generate: vi.fn(), complete: secondary },
  ]);
  await fallback.generate('one');
  await fallback.generate('two');
  expect(primary).toHaveBeenCalledTimes(1);
  expect(secondary).toHaveBeenCalledTimes(2);
  const denied = new CircuitBreakingProvider(
    {
      name: 'denied',
      generate: vi.fn(),
      complete: vi.fn().mockRejectedValue(new LLMGatewayError('authentication', false)),
    },
    { threshold: 1 }
  );
  await expect(denied.generate('no')).rejects.toMatchObject({ code: 'authentication' });
  expect(denied.snapshot().state).toBe('closed');
});
