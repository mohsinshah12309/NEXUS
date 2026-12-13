import { afterEach, expect, it, vi } from 'vitest';

import { streamCompletion } from './streaming';

import { createLLMProviderFromEnv, OllamaLLMProvider, OpenAICompatibleLLMProvider } from './index';
afterEach(() => vi.unstubAllGlobals());
async function collect(events: AsyncIterable<unknown>): Promise<unknown[]> {
  const result = [];
  for await (const event of events) result.push(event);
  return result;
}
it('rejects paid providers, paid fallbacks, remote Ollama and paid model overrides before network access', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  for (const env of [
    { LLM_PROVIDER: 'openai' },
    { LLM_FALLBACK_PROVIDERS: 'groq' },
    { OLLAMA_BASE_URL: 'https://paid.example' },
    { LLM_PROVIDER: 'openrouter', OPENROUTER_MODEL: 'gpt-4o' },
  ])
    expect(() => createLLMProviderFromEnv(env)).toThrow('Free-only');
  const provider = new OpenAICompatibleLLMProvider(
    'openrouter',
    'https://openrouter.ai/api/v1/chat/completions',
    'fixture',
    'openrouter/free'
  );
  await expect(provider.complete({ prompt: 'Hello', config: { model: 'gpt-4o' } })).rejects.toThrow(
    'Free-only'
  );
  expect(() => provider.stream({ prompt: 'Hello', config: { model: 'gpt-4o' } })).toThrow(
    'Free-only'
  );
  expect(fetcher).not.toHaveBeenCalled();
});
it('streams Ollama and OpenRouter deltas and provider usage across fragmented responses', async () => {
  const fetcher = vi.fn().mockImplementation(async (url: string) => {
    const body = url.includes('/api/chat')
      ? '{"message":{"content":"Hello"}}\n{"done":true,"prompt_eval_count":3,"eval_count":2}\n'
      : 'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: {"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]\n\n';
    const bytes = new TextEncoder().encode(body);
    return new Response(
      new ReadableStream({
        start(c): void {
          for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7));
          c.close();
        },
      })
    );
  });
  vi.stubGlobal('fetch', fetcher);
  for (const provider of [
    new OllamaLLMProvider(),
    new OpenAICompatibleLLMProvider(
      'openrouter',
      'https://openrouter.ai/api/v1/chat/completions',
      'fixture',
      'openrouter/free'
    ),
  ])
    expect(await collect(provider.stream({ prompt: 'hello' }))).toEqual([
      { type: 'delta', text: 'Hello' },
      { type: 'usage', usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 } },
    ]);
});
it('normalizes rate limits without exposing upstream content and rejects truncated streams', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('secret upstream detail', { status: 429 }))
  );
  await expect(
    collect(streamCompletion('https://example.test', {}, {}, 'openai'))
  ).rejects.toMatchObject({ code: 'rate_limit', retryable: true });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('data: {"choices":[]}\n')));
  await expect(
    collect(streamCompletion('https://example.test', {}, {}, 'openai'))
  ).rejects.toMatchObject({ code: 'invalid_response' });
});
it('cancels before network access and releases an early-closed stream', async () => {
  const controller = new AbortController();
  controller.abort();
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  await expect(
    collect(streamCompletion('https://example.test', {}, {}, 'openai', controller.signal))
  ).rejects.toMatchObject({ code: 'cancelled' });
  expect(fetcher).not.toHaveBeenCalled();
  const cancel = vi.fn();
  fetcher.mockResolvedValue(
    new Response(
      new ReadableStream({
        start(c): void {
          c.enqueue(
            new TextEncoder().encode('data: {"choices":[{"delta":{"content":"first"}}]}\n')
          );
        },
        cancel,
      })
    )
  );
  for await (const event of streamCompletion('https://example.test', {}, {}, 'openai')) {
    expect(event.type).toBe('delta');
    break;
  }
  expect(cancel).toHaveBeenCalled();
});
