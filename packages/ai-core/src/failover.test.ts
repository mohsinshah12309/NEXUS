import { expect, it, vi } from 'vitest';

import { LLMGatewayError, ResilientLLMProvider, type LLMProvider } from './index';
function fixture(name: string): LLMProvider & { complete: NonNullable<LLMProvider['complete']> } {
  return {
    name,
    generate: vi.fn(),
    complete: vi.fn().mockResolvedValue({ content: 'ok', provider: name }),
  };
}
it('fails over only retryable typed errors while preserving budgets and cancellation', async () => {
  const a = fixture('first'),
    b = fixture('second');
  vi.mocked(a.complete).mockRejectedValue(new LLMGatewayError('rate_limit', true));
  const router = new ResilientLLMProvider([a, b]);
  await router.complete({
    prompt: 'hello',
    config: { model: 'qwen2.5-coder:7b', maxTokens: 35, temperature: 0 },
  });
  expect(b.complete).toHaveBeenCalledWith(
    expect.objectContaining({
      config: { maxTokens: 35, temperature: 0 },
      signal: expect.any(AbortSignal),
    })
  );
  for (const error of [
    new LLMGatewayError('authentication', false),
    new LLMGatewayError('invalid_response', false),
    new Error('policy denied'),
  ]) {
    vi.mocked(a.complete).mockRejectedValue(error);
    vi.mocked(b.complete).mockClear();
    await expect(router.complete({ prompt: 'hello' })).rejects.toBe(error);
    expect(b.complete).not.toHaveBeenCalled();
  }
});
it('stops on cancellation and bounds uncooperative providers without starting fallback', async () => {
  const a = fixture('first'),
    b = fixture('second');
  vi.mocked(a.complete).mockImplementation(() => new Promise(() => undefined));
  const router = new ResilientLLMProvider([a, b], 30);
  await expect(router.complete({ prompt: 'hello' })).rejects.toMatchObject({ code: 'timeout' });
  expect(b.complete).not.toHaveBeenCalled();
  const controller = new AbortController();
  controller.abort();
  await expect(
    router.complete({ prompt: 'hello', signal: controller.signal })
  ).rejects.toMatchObject({ code: 'cancelled' });
  expect(a.complete).toHaveBeenCalledOnce();
});
it('caps attempts and never exposes upstream errors in exhaustion messages', async () => {
  const a = fixture('first'),
    b = fixture('second');
  for (const p of [a, b])
    vi.mocked(p.complete).mockRejectedValue(new LLMGatewayError('unavailable', true));
  await expect(
    new ResilientLLMProvider([a, b]).complete({ prompt: 'hello' })
  ).rejects.toMatchObject({ code: 'unavailable' });
  expect(a.complete).toHaveBeenCalledOnce();
  expect(b.complete).toHaveBeenCalledOnce();
  expect(() => new ResilientLLMProvider(Array.from({ length: 5 }, () => a))).toThrow('bounded');
});
