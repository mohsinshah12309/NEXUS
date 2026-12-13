import { z } from 'zod';

import type { LLMStreamEvent } from './streaming';

import type { LLMCompletionRequest, LLMCompletionResponse, LLMProvider } from './index';
const RouteSchema = z
  .object({
    provider: z.enum(['ollama', 'openrouter']),
    model: z.string().min(1),
    capabilities: z.array(z.enum(['text', 'json', 'stream'])).min(1),
    residency: z.enum(['local', 'global']),
    contextTokens: z.number().int().min(1).max(1000000),
    maxOutputTokens: z.number().int().min(1).max(1000),
    latencyMs: z.number().int().min(1).max(60000),
    inputUsdPerMillion: z.literal(0),
    outputUsdPerMillion: z.literal(0),
  })
  .strict();
const PolicySchema = z
  .object({
    routes: z.array(RouteSchema).min(1).max(32),
    residency: z.enum(['local', 'global']).default('local'),
    maxLatencyMs: z.number().int().min(1).max(60000).default(60000),
  })
  .strict();
export class PolicyRoutedProvider implements LLMProvider {
  readonly name = 'policy-router';
  private readonly policy: z.infer<typeof PolicySchema>;
  constructor(
    rawPolicy: string,
    private readonly providers: ReadonlyMap<string, LLMProvider>
  ) {
    this.policy = PolicySchema.parse(JSON.parse(rawPolicy));
    const keys = new Set<string>();
    for (const route of this.policy.routes) {
      const key = `${route.provider}:${route.model}`;
      if (keys.has(key) || !providers.has(route.provider))
        throw new Error('Duplicate or unavailable model route');
      keys.add(key);
      if (
        route.provider === 'openrouter' &&
        (route.residency !== 'global' ||
          (!route.model.endsWith(':free') && route.model !== 'openrouter/free'))
      )
        throw new Error('OpenRouter routes require global residency and free models');
      if (route.provider === 'ollama' && route.residency !== 'local')
        throw new Error('Local Ollama residency required');
    }
  }
  private select(
    request: LLMCompletionRequest,
    streaming: boolean
  ): { provider: LLMProvider; request: LLMCompletionRequest } {
    const outputTokens = request.config?.maxTokens ?? 1000;
    if (!Number.isInteger(outputTokens) || outputTokens < 1 || outputTokens > 1000)
      throw new Error('Invalid routing output budget');
    const tokens =
      Math.ceil((request.prompt.length + (request.systemPrompt?.length ?? 0)) / 4) + outputTokens;
    const route = this.policy.routes
      .filter(
        (candidate) =>
          (this.policy.residency !== 'local' || candidate.residency === 'local') &&
          candidate.latencyMs <= this.policy.maxLatencyMs &&
          candidate.contextTokens >= tokens &&
          candidate.maxOutputTokens >= outputTokens &&
          candidate.capabilities.includes(request.responseFormat === 'json' ? 'json' : 'text') &&
          (!streaming || candidate.capabilities.includes('stream'))
      )
      .sort(
        (a, b) =>
          a.latencyMs - b.latencyMs ||
          a.provider.localeCompare(b.provider) ||
          a.model.localeCompare(b.model)
      )[0];
    if (!route) throw new Error('No free model satisfies routing policy');
    const provider = this.providers.get(route.provider);
    if (!provider) throw new Error('Configured routing provider unavailable');
    return {
      provider,
      request: {
        ...request,
        config: {
          ...request.config,
          provider: route.provider,
          model: route.model,
          maxTokens: outputTokens,
        },
      },
    };
  }
  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const selected = this.select(request, false);
    if (!selected.provider.complete) throw new Error('Completion capability unavailable');
    return selected.provider.complete(selected.request);
  }
  stream(request: LLMCompletionRequest): AsyncIterable<LLMStreamEvent> {
    const selected = this.select(request, true);
    if (!selected.provider.stream) throw new Error('Streaming capability unavailable');
    return selected.provider.stream(selected.request);
  }
  async generate(prompt: string): Promise<string> {
    return (await this.complete({ prompt })).content;
  }
}
