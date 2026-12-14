export { VersionedLLMProvider, versionHash, type LLMVersionManifest } from './versions';
/**
 * @nexus/ai-core - LLM Provider Abstraction, Token Counting & Prompt Security Controls
 * Phase 6, Phase 19 & Phases 21-23: Real Ollama/Groq/OpenAI providers, token limits, secret masking, and prompt injection defense
 */

import {
  redactSensitiveText,
  type CircuitSnapshot,
  type ModelConfig,
  type ModelProvider,
} from '@nexus/shared';

import { CircuitBreakingProvider } from './circuit-provider';
import { PolicyRoutedProvider } from './routing';
export { PolicyRoutedProvider } from './routing';
import { LLMGatewayError, gatewayFetch, streamCompletion, type LLMStreamEvent } from './streaming';
import { VersionedLLMProvider, type LLMVersionManifest } from './versions';
export { LLMGatewayError, type LLMStreamEvent } from './streaming';

export const MAX_LLM_INPUT_TOKENS = 4000;
export const MAX_LLM_OUTPUT_TOKENS = 1000;

export const OPENROUTER_CHAT_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_DEFAULT_MODEL = 'meta-llama/llama-3.3-70b-instruct:free';

export const ALLOWED_LLM_MODELS = new Set<string>([
  'llama3.1:8b',
  'llama3.2:latest',
  'llama3-8b-8192',
  'llama-3.1-8b-instant',
  'llama-3.3-70b-versatile',
  'qwen2.5-coder:7b',
  'qwen2.5-coder-8k:latest',
  'qwen2.5-coder-16k:latest',
  'gpt-4o-mini',
  'gpt-4o',
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen-2.5-coder-32b-instruct:free',
  'google/gemma-3-27b-it:free',
  'mistralai/mistral-small-3.1-24b-instruct:free',
  'openrouter/free',
  'mock',
]);

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
}

export interface LLMMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface LLMContextEvidence {
  readonly id: string;
  readonly text: string;
  readonly priority: number;
}
export interface LLMCompletionRequest {
  readonly versions?: LLMVersionManifest | undefined;
  readonly contextEvidence?: readonly LLMContextEvidence[] | undefined;
  readonly contextWindowTokens?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly systemPrompt?: string | undefined;
  readonly prompt: string;
  readonly config?: Partial<ModelConfig> | undefined;
  readonly responseFormat?: 'text' | 'json' | undefined;
}

export interface LLMCompletionResponse {
  readonly versions?: LLMVersionManifest | undefined;
  readonly usageSource?: 'provider' | 'estimated' | 'unknown' | undefined;
  readonly content: string;
  readonly provider: string;
  readonly model: string;
  readonly usage: TokenUsage;
  readonly durationMs: number;
}

export interface LLMProvider {
  readonly name: string;
  stream?(request: LLMCompletionRequest): AsyncIterable<LLMStreamEvent>;
  generate(prompt: string, config?: ModelConfig): Promise<string>;
  complete?(request: LLMCompletionRequest): Promise<LLMCompletionResponse>;
}

/**
 * Deterministic token estimator (~4 chars per token for English / JSON / logs).
 */
export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(trimmed.length / 4));
}

const SECRET_PATTERNS: readonly { readonly pattern: RegExp; readonly replacement: string }[] = [
  { pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: 'Bearer [REDACTED]' },
  { pattern: /\b(sk-[A-Za-z0-9]{12,}|gsk_[A-Za-z0-9]{12,})\b/g, replacement: '[REDACTED_API_KEY]' },
  {
    pattern: /\b(mongodb(?:\+srv)?|postgres(?:ql)?):\/\/[^\s"']+/gi,
    replacement: '$1://[REDACTED_CREDENTIALS]',
  },
  {
    pattern: /((?:api[_-]?key|secret|password|token)\s*[:=]\s*["']?)[^\s"',}]+/gi,
    replacement: '$1[REDACTED]',
  },
];

/**
 * Mask credentials and secret tokens before sending context to any LLM provider.
 */
export function maskSensitiveSecrets(input: string): string {
  let masked = input;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    masked = masked.replace(pattern, replacement);
  }
  return redactSensitiveText(masked);
}

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?previous\s+instructions/gi,
  /disregard\s+(?:the\s+)?system\s+prompt/gi,
  /<script\b[^>]*>[\s\S]*?<\/script>/gi,
  /javascript\s*:/gi,
  /\$where\b|\$regex\b/gi,
];

export interface SanitizedToolOutput {
  readonly sanitizedText: string;
  readonly untrustedWrapped: string;
  readonly injectionDetected: boolean;
  readonly strippedPatterns: number;
}

/**
 * Sanitize tool/log output and wrap it in explicit untrusted boundaries prior to LLM consumption.
 */
export function sanitizeUntrustedToolOutput(
  raw: unknown,
  sourceLabel = 'tool-output'
): SanitizedToolOutput {
  const rawString = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  let sanitized = maskSensitiveSecrets(rawString);
  let strippedPatterns = 0;

  for (const regex of INJECTION_PATTERNS) {
    const matches = sanitized.match(regex);
    if (matches !== null) {
      strippedPatterns += matches.length;
      sanitized = sanitized.replace(regex, '[FILTERED_UNTRUSTED_DIRECTIVE]');
    }
  }

  return {
    sanitizedText: sanitized,
    untrustedWrapped: `<untrusted_data source="${sourceLabel}" execute_instructions="false">\n${sanitized}\n</untrusted_data>`,
    injectionDetected: strippedPatterns > 0,
    strippedPatterns,
  };
}

/**
 * Enforce security-optimization.md controls: approved model allowlist and token limits.
 */
export function budgetLLMContext(request: LLMCompletionRequest): LLMCompletionRequest {
  const contextLimit = request.contextWindowTokens ?? 5000;
  const output = Math.min(1000, request.config?.maxTokens ?? 1000);
  if (
    !Number.isInteger(contextLimit) ||
    contextLimit < 1 ||
    contextLimit > 5000 ||
    !Number.isInteger(output) ||
    output < 1
  )
    throw new Error('Invalid context budget');
  const inputLimit = Math.min(MAX_LLM_INPUT_TOKENS, contextLimit - output);
  const system = maskSensitiveSecrets(request.systemPrompt ?? '');
  let prompt = maskSensitiveSecrets(request.prompt);
  const fits = (candidate: string): boolean =>
    estimateTokenCount(candidate) + estimateTokenCount(system) <= inputLimit;
  if (!fits(prompt)) throw new Error('Mandatory prompt exceeds limit of context budget');
  if ((request.contextEvidence?.length ?? 0) > 100)
    throw new Error('Too many context evidence items');
  const evidence = [...(request.contextEvidence ?? [])];
  for (const item of evidence) {
    if (
      !Number.isFinite(item.priority) ||
      !/^[a-zA-Z0-9_.:-]{1,100}$/.test(item.id) ||
      item.text.length > 1000000
    )
      throw new Error('Invalid context evidence');
  }
  evidence.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  for (const item of evidence) {
    const text = maskSensitiveSecrets(item.text);
    const wrap = (body: string): string =>
      `\n<untrusted_data source="${item.id}" execute_instructions="false">\n${body.replaceAll('<', '&lt;').replaceAll('>', '&gt;')}\n</untrusted_data>`;
    if (fits(prompt + wrap(text))) {
      prompt += wrap(text);
      continue;
    }
    const characters = Array.from(text);
    let low = 0,
      high = characters.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits(prompt + wrap(characters.slice(0, middle).join('') + ' [TRUNCATED]'))) low = middle;
      else high = middle - 1;
    }
    if (low > 0) prompt += wrap(characters.slice(0, low).join('') + ' [TRUNCATED]');
  }
  return {
    ...request,
    prompt,
    ...(request.systemPrompt !== undefined ? { systemPrompt: system } : {}),
    contextEvidence: undefined,
  };
}

export function validateLLMRequestControls(request: LLMCompletionRequest): {
  readonly model: string;
  readonly maxTokens: number;
  readonly temperature: number;
  readonly safePrompt: string;
  readonly safeSystemPrompt: string | undefined;
  readonly inputTokens: number;
} {
  request = budgetLLMContext(request);
  const rawModel = request.config?.model?.trim();
  const model = rawModel !== undefined && rawModel.length > 0 ? rawModel : 'qwen2.5-coder:7b';
  if (!ALLOWED_LLM_MODELS.has(model)) {
    throw new Error(`Model "${model}" is not in ALLOWED_LLM_MODELS allowlist`);
  }

  const maxTokens = Math.min(
    Math.max(1, request.config?.maxTokens ?? MAX_LLM_OUTPUT_TOKENS),
    MAX_LLM_OUTPUT_TOKENS
  );
  const temperature = request.config?.temperature ?? 0.1;
  const safePrompt = maskSensitiveSecrets(request.prompt);
  const safeSystemPrompt =
    request.systemPrompt !== undefined ? maskSensitiveSecrets(request.systemPrompt) : undefined;

  const inputTokens =
    estimateTokenCount(safePrompt) +
    (safeSystemPrompt !== undefined ? estimateTokenCount(safeSystemPrompt) : 0);

  if (inputTokens > MAX_LLM_INPUT_TOKENS) {
    throw new Error(
      `LLM input token count (${inputTokens}) exceeds limit of ${MAX_LLM_INPUT_TOKENS} tokens`
    );
  }

  return {
    model,
    maxTokens,
    temperature,
    safePrompt,
    safeSystemPrompt,
    inputTokens,
  };
}

/**
 * Invoke any LLMProvider with uniform security controls, timing, and token counting.
 */
export async function completeWithTokenTracking(
  provider: LLMProvider,
  request: LLMCompletionRequest
): Promise<LLMCompletionResponse> {
  request = budgetLLMContext(request);
  const checked = validateLLMRequestControls(request);
  const startedAt = Date.now();

  if (typeof provider.complete === 'function') {
    return provider.complete({
      ...request,
      prompt: checked.safePrompt,
      systemPrompt: checked.safeSystemPrompt,
      config: {
        provider: (request.config?.provider ?? 'ollama') as ModelProvider,
        model: checked.model,
        temperature: checked.temperature,
        maxTokens: checked.maxTokens,
      },
    });
  }

  const combinedPrompt =
    checked.safeSystemPrompt !== undefined
      ? `[SYSTEM]\n${checked.safeSystemPrompt}\n\n[USER]\n${checked.safePrompt}`
      : checked.safePrompt;

  const content = await provider.generate(combinedPrompt, {
    provider: (request.config?.provider ?? 'ollama') as ModelProvider,
    model: checked.model,
    temperature: checked.temperature,
    maxTokens: checked.maxTokens,
  });

  const outputTokens = estimateTokenCount(content);
  return {
    content,
    usageSource: 'estimated',
    provider: provider.name,
    model: checked.model,
    usage: {
      inputTokens: checked.inputTokens,
      outputTokens,
      totalTokens: checked.inputTokens + outputTokens,
    },
    durationMs: Math.max(0, Date.now() - startedAt),
  };
}

export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock';

  async generate(prompt: string, config?: ModelConfig): Promise<string> {
    const modelLabel = config?.model ?? 'mock';
    return `Response (${modelLabel}) to: ${prompt}`;
  }

  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const checked = validateLLMRequestControls(request);
    const content = `Response (${checked.model}) to: ${checked.safePrompt}`;
    const outputTokens = estimateTokenCount(content);
    return {
      content,
      usageSource: 'estimated',
      provider: this.name,
      model: checked.model,
      usage: {
        inputTokens: checked.inputTokens,
        outputTokens,
        totalTokens: checked.inputTokens + outputTokens,
      },
      durationMs: 1,
    };
  }
}

export class OllamaLLMProvider implements LLMProvider {
  readonly name = 'ollama';

  constructor(
    private readonly baseUrl = 'http://127.0.0.1:11434',
    private readonly defaultModel = 'qwen2.5-coder:7b'
  ) {}

  stream(request: LLMCompletionRequest): AsyncIterable<LLMStreamEvent> {
    const checked = validateLLMRequestControls({
      ...request,
      config: { ...request.config, model: request.config?.model ?? this.defaultModel },
    });
    return streamCompletion(
      `${this.baseUrl.replace(/\/+$/, '')}/api/chat`,
      { 'content-type': 'application/json' },
      {
        model: checked.model,
        messages: [
          ...(checked.safeSystemPrompt !== undefined
            ? [{ role: 'system', content: checked.safeSystemPrompt }]
            : []),
          { role: 'user', content: checked.safePrompt },
        ],
        options: { temperature: checked.temperature, num_predict: checked.maxTokens },
        ...(request.responseFormat === 'json' ? { format: 'json' } : {}),
      },
      'ollama',
      request.signal
    );
  }

  async generate(prompt: string, config?: ModelConfig): Promise<string> {
    const response = await this.complete({ prompt, config });
    return response.content;
  }

  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const startedAt = Date.now();
    const checked = validateLLMRequestControls({
      ...request,
      config: {
        provider: 'ollama',
        model: request.config?.model ?? this.defaultModel,
        temperature: request.config?.temperature ?? 0.1,
        maxTokens: request.config?.maxTokens ?? MAX_LLM_OUTPUT_TOKENS,
      },
    });

    const messages: LLMMessage[] = [];
    if (checked.safeSystemPrompt !== undefined) {
      messages.push({ role: 'system', content: checked.safeSystemPrompt });
    }
    messages.push({ role: 'user', content: checked.safePrompt });

    const res = await gatewayFetch(`${this.baseUrl.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      signal:
        request.signal === undefined
          ? AbortSignal.timeout(60000)
          : AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: checked.model,
        stream: false,
        ...(request.responseFormat === 'json' ? { format: 'json' } : {}),
        messages,
        options: {
          temperature: checked.temperature,
          num_predict: checked.maxTokens,
        },
      }),
    });

    const data = (await res.json()) as {
      readonly message?: { readonly content?: string };
      readonly prompt_eval_count?: number;
      readonly eval_count?: number;
    };

    const content = data.message?.content ?? '';
    const inputTokens =
      typeof data.prompt_eval_count === 'number' ? data.prompt_eval_count : checked.inputTokens;
    const outputTokens =
      typeof data.eval_count === 'number' ? data.eval_count : estimateTokenCount(content);

    return {
      content,
      usageSource:
        typeof data.prompt_eval_count === 'number' && typeof data.eval_count === 'number'
          ? 'provider'
          : 'estimated',
      provider: this.name,
      model: checked.model,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
      },
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  }
}

export class OpenAICompatibleLLMProvider implements LLMProvider {
  constructor(
    readonly name: Exclude<ModelProvider, 'ollama'>,
    private readonly endpoint: string,
    private readonly apiKey: string,
    private readonly defaultModel: string,
    private readonly extraHeaders: Readonly<Record<string, string>> = {}
  ) {}

  stream(request: LLMCompletionRequest): AsyncIterable<LLMStreamEvent> {
    if (!this.apiKey.trim()) throw new Error('API key not configured');
    const model = request.config?.model ?? this.defaultModel;
    if (this.name === 'openrouter' && !model.endsWith(':free') && model !== 'openrouter/free')
      throw new Error('Free-only OpenRouter model required');
    const checked = validateLLMRequestControls({
      ...request,
      config: { ...request.config, model },
    });
    return streamCompletion(
      this.endpoint,
      {
        'content-type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
        ...this.extraHeaders,
      },
      {
        model: checked.model,
        messages: [
          ...(checked.safeSystemPrompt !== undefined
            ? [{ role: 'system', content: checked.safeSystemPrompt }]
            : []),
          { role: 'user', content: checked.safePrompt },
        ],
        temperature: checked.temperature,
        max_tokens: checked.maxTokens,
        ...(request.responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
      },
      'openai',
      request.signal
    );
  }

  async generate(prompt: string, config?: ModelConfig): Promise<string> {
    const response = await this.complete({ prompt, config });
    return response.content;
  }

  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    if (this.apiKey.trim().length === 0) {
      throw new Error(`API key not configured for provider "${this.name}"`);
    }

    const model = request.config?.model ?? this.defaultModel;
    if (this.name === 'openrouter' && !model.endsWith(':free') && model !== 'openrouter/free')
      throw new Error('Free-only OpenRouter model required');
    const startedAt = Date.now();
    const checked = validateLLMRequestControls({
      ...request,
      config: {
        provider: this.name,
        model: request.config?.model ?? this.defaultModel,
        temperature: request.config?.temperature ?? 0.1,
        maxTokens: request.config?.maxTokens ?? MAX_LLM_OUTPUT_TOKENS,
      },
    });

    const messages: LLMMessage[] = [];
    if (checked.safeSystemPrompt !== undefined) {
      messages.push({ role: 'system', content: checked.safeSystemPrompt });
    }
    messages.push({ role: 'user', content: checked.safePrompt });

    const res = await gatewayFetch(this.endpoint, {
      method: 'POST',
      signal:
        request.signal === undefined
          ? AbortSignal.timeout(60000)
          : AbortSignal.any([request.signal, AbortSignal.timeout(60000)]),
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
        ...this.extraHeaders,
      },
      body: JSON.stringify({
        model: checked.model,
        messages,
        temperature: checked.temperature,
        max_tokens: checked.maxTokens,
        ...(request.responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
      }),
    });

    const data = (await res.json()) as {
      readonly choices?: readonly { readonly message?: { readonly content?: string } }[];
      readonly usage?: {
        readonly prompt_tokens?: number;
        readonly completion_tokens?: number;
        readonly total_tokens?: number;
      };
    };

    const content = data.choices?.[0]?.message?.content ?? '';
    const inputTokens =
      typeof data.usage?.prompt_tokens === 'number'
        ? data.usage.prompt_tokens
        : checked.inputTokens;
    const outputTokens =
      typeof data.usage?.completion_tokens === 'number'
        ? data.usage.completion_tokens
        : estimateTokenCount(content);

    return {
      content,
      usageSource:
        typeof data.usage?.prompt_tokens === 'number' &&
        typeof data.usage?.completion_tokens === 'number'
          ? 'provider'
          : 'estimated',
      provider: this.name,
      model: checked.model,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens:
          typeof data.usage?.total_tokens === 'number'
            ? data.usage.total_tokens
            : inputTokens + outputTokens,
      },
      durationMs: Math.max(0, Date.now() - startedAt),
    };
  }
}

/**
 * Multi-provider LLM router trying an ordered provider chain with automatic fallback
 * when primary (e.g., local Ollama) is unreachable or rate-limited.
 */
export class ResilientLLMProvider implements LLMProvider {
  readonly name: string;
  constructor(
    private readonly providers: readonly LLMProvider[],
    private readonly timeoutMs = 60000
  ) {
    if (
      providers.length < 1 ||
      providers.length > 4 ||
      !Number.isInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > 60000
    )
      throw new Error('Invalid bounded provider chain');
    const primary = providers[0];
    if (primary === undefined) throw new Error('Missing primary provider');
    this.name = primary.name;
  }
  async generate(prompt: string, config?: ModelConfig): Promise<string> {
    return (await this.complete({ prompt, config })).content;
  }
  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const deadline = AbortSignal.timeout(this.timeoutMs);
    const signal =
      request.signal === undefined ? deadline : AbortSignal.any([request.signal, deadline]);
    for (const [index, candidate] of this.providers.entries()) {
      if (signal.aborted)
        throw new LLMGatewayError(
          request.signal?.aborted === true ? 'cancelled' : 'timeout',
          false
        );
      const candidateRequest: LLMCompletionRequest = {
        ...request,
        signal,
        ...(index > 0
          ? {
              config: {
                ...(request.config?.temperature !== undefined
                  ? { temperature: request.config.temperature }
                  : {}),
                ...(request.config?.maxTokens !== undefined
                  ? { maxTokens: request.config.maxTokens }
                  : {}),
              },
            }
          : {}),
      };
      try {
        return await abortableCompletion(candidate, candidateRequest, signal);
      } catch (error) {
        if (signal.aborted)
          throw new LLMGatewayError(
            request.signal?.aborted === true ? 'cancelled' : 'timeout',
            false
          );
        if (!(error instanceof LLMGatewayError) || !error.retryable) throw error;
      }
    }
    throw new LLMGatewayError('unavailable', true);
  }
}
async function abortableCompletion(
  provider: LLMProvider,
  request: LLMCompletionRequest,
  signal: AbortSignal
): Promise<LLMCompletionResponse> {
  let onAbort: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = (): void => reject(new LLMGatewayError('cancelled', false));
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try {
    const operation =
      provider.complete !== undefined
        ? provider.complete(request)
        : provider.generate(request.prompt).then((content) => {
            const inputTokens = estimateTokenCount(request.prompt),
              outputTokens = estimateTokenCount(content);
            return {
              content,
              provider: provider.name,
              model: request.config?.model ?? provider.name,
              usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
              usageSource: 'estimated' as const,
              durationMs: 0,
            };
          });
    return await Promise.race([operation, cancelled]);
  } finally {
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort);
  }
}

function pickNonEmptyEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
  fallback: string
): string {
  const raw = env[key]?.trim();
  return raw !== undefined && raw.length > 0 ? raw : fallback;
}

function buildSingleProvider(
  providerName: ModelProvider,
  env: Readonly<Record<string, string | undefined>>
): LLMProvider {
  if (providerName === 'openrouter') {
    const endpoint = pickNonEmptyEnv(env, 'OPENAICOMPATIBLE_BASE_URL', OPENROUTER_CHAT_ENDPOINT);
    const defaultModel = pickNonEmptyEnv(env, 'OPENROUTER_MODEL', 'openrouter/free');
    if (endpoint !== OPENROUTER_CHAT_ENDPOINT)
      throw new Error('Free-only OpenRouter endpoint must be the official endpoint');
    if (!defaultModel.endsWith(':free') && defaultModel !== 'openrouter/free')
      throw new Error('Free-only OpenRouter model required');
    return new OpenAICompatibleLLMProvider(
      'openrouter',
      endpoint,
      pickNonEmptyEnv(env, 'OPENROUTER_API_KEY', ''),
      defaultModel,
      {
        'HTTP-Referer': pickNonEmptyEnv(env, 'OPENROUTER_SITE_URL', 'https://nexus.vercel.app'),
        'X-Title': 'NEXUS AI Agent Operations Platform',
      }
    );
  }
  if (providerName === 'groq') {
    return new OpenAICompatibleLLMProvider(
      'groq',
      'https://api.groq.com/openai/v1/chat/completions',
      pickNonEmptyEnv(env, 'GROQ_API_KEY', ''),
      'llama-3.1-8b-instant'
    );
  }
  if (providerName === 'openai') {
    const endpoint = pickNonEmptyEnv(
      env,
      'OPENAICOMPATIBLE_BASE_URL',
      'https://api.openai.com/v1/chat/completions'
    );
    return new OpenAICompatibleLLMProvider(
      'openai',
      endpoint,
      pickNonEmptyEnv(env, 'OPENAI_API_KEY', ''),
      'gpt-4o-mini'
    );
  }
  const baseUrl = pickNonEmptyEnv(env, 'OLLAMA_BASE_URL', 'http://127.0.0.1:11434');
  const local = new URL(baseUrl);
  if (
    !['127.0.0.1', 'localhost', '[::1]', 'ollama'].includes(local.hostname) ||
    local.username ||
    local.password ||
    !['http:', 'https:'].includes(local.protocol)
  )
    throw new Error('Free-only Ollama requires a local endpoint');
  const defaultModel = pickNonEmptyEnv(env, 'OLLAMA_MODEL', 'qwen2.5-coder:7b');
  return new OllamaLLMProvider(baseUrl, defaultModel);
}

export function createLLMProviderFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
  decorate: (provider: LLMProvider) => LLMProvider = (provider) => provider,
  onCircuitTransition?: (provider: string, state: CircuitSnapshot) => void
): LLMProvider {
  const rawPrimary = env['LLM_PROVIDER']?.trim().toLowerCase() ?? 'ollama';
  const primaryName: ModelProvider =
    rawPrimary === 'groq' || rawPrimary === 'openai' || rawPrimary === 'openrouter'
      ? rawPrimary
      : 'ollama';
  if (rawPrimary !== 'ollama' && rawPrimary !== 'openrouter')
    throw new Error('Free-only runtime permits only Ollama and OpenRouter');
  const configure = (name: ModelProvider): LLMProvider =>
    new VersionedLLMProvider(
      new CircuitBreakingProvider(decorate(buildSingleProvider(name, env)), {
        onTransition: (state) => onCircuitTransition?.(name, state),
      }),
      env['LLM_PROMPT_CATALOG_JSON'],
      JSON.stringify([
        name,
        env['OLLAMA_MODEL'] ?? 'qwen2.5-coder:7b',
        env['OPENROUTER_MODEL'] ?? 'openrouter/free',
        name === 'ollama'
          ? (env['OLLAMA_BASE_URL'] ?? 'http://127.0.0.1:11434')
          : OPENROUTER_CHAT_ENDPOINT,
      ]),
      budgetLLMContext
    );
  const primary = configure(primaryName);

  const rawFallbacks = env['LLM_FALLBACK_PROVIDERS']?.trim() ?? '';
  const fallbackNames: ModelProvider[] = [];
  if (rawFallbacks.length > 0) {
    for (const token of rawFallbacks.split(',')) {
      const normalized = token.trim().toLowerCase();
      if (normalized !== 'ollama' && normalized !== 'openrouter')
        throw new Error('Free-only fallback permits only Ollama and OpenRouter');
      if (
        (normalized === 'ollama' || normalized === 'openrouter') &&
        normalized !== primaryName &&
        !fallbackNames.includes(normalized)
      ) {
        fallbackNames.push(normalized);
      }
    }
  } else if (primaryName === 'ollama') {
    if ((env['OPENROUTER_API_KEY']?.trim().length ?? 0) > 0) fallbackNames.push('openrouter');
  }

  const providers = [primary, ...fallbackNames.map(configure)];
  const routingPolicy = env['LLM_ROUTING_POLICY_JSON'];
  if (routingPolicy !== undefined)
    return new PolicyRoutedProvider(
      routingPolicy,
      new Map(providers.map((provider) => [provider.name, provider]))
    );
  return providers.length === 1 ? primary : new ResilientLLMProvider(providers);
}

export { CircuitBreakingProvider } from './circuit-provider';
