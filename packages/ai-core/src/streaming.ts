function isAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}
import type { TokenUsage } from './index';

export class LLMGatewayError extends Error {
  constructor(
    readonly code:
      | 'cancelled'
      | 'timeout'
      | 'rate_limit'
      | 'authentication'
      | 'unavailable'
      | 'invalid_response',
    readonly retryable: boolean
  ) {
    super(`LLM gateway: ${code}`);
    this.name = 'LLMGatewayError';
  }
}
export type LLMStreamEvent =
  | { readonly type: 'delta'; readonly text: string }
  | { readonly type: 'usage'; readonly usage: TokenUsage };
export async function* streamCompletion(
  endpoint: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  protocol: 'ollama' | 'openai',
  signal?: AbortSignal
): AsyncGenerator<LLMStreamEvent> {
  const controller = new AbortController();
  const cancel = (): void => controller.abort();
  if (isAborted(signal)) throw new LLMGatewayError('cancelled', false);
  signal?.addEventListener('abort', cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 60000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...body,
        stream: true,
        ...(protocol === 'openai' ? { stream_options: { include_usage: true } } : {}),
      }),
      signal: controller.signal,
      redirect: 'error',
    });
    if (!response.ok)
      throw new LLMGatewayError(
        response.status === 429
          ? 'rate_limit'
          : response.status === 401 || response.status === 403
            ? 'authentication'
            : 'unavailable',
        response.status === 429 || response.status >= 500
      );
    if (!response.body) throw new LLMGatewayError('invalid_response', false);
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '',
      bytes = 0,
      complete = false;
    while (!complete) {
      const chunk = await reader.read();
      bytes += chunk.value?.byteLength ?? 0;
      if (bytes > 1048576) throw new LLMGatewayError('invalid_response', false);
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      if (chunk.done && buffer) {
        lines.push(buffer);
        buffer = '';
      }
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith(':') || (protocol === 'openai' && !line.startsWith('data:')))
          continue;
        const payload = protocol === 'openai' ? line.slice(5).trim() : line;
        if (payload === '[DONE]') {
          complete = true;
          break;
        }
        const data = JSON.parse(payload) as {
          error?: unknown;
          done?: boolean;
          message?: { content?: unknown };
          choices?: { delta?: { content?: unknown } }[];
          usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
          prompt_eval_count?: unknown;
          eval_count?: unknown;
        };
        if (data.error !== undefined) throw new LLMGatewayError('unavailable', true);
        const text =
          protocol === 'ollama' ? data.message?.content : data.choices?.[0]?.delta?.content;
        if (typeof text === 'string' && text) yield { type: 'delta', text };
        const input = protocol === 'ollama' ? data.prompt_eval_count : data.usage?.prompt_tokens;
        const output = protocol === 'ollama' ? data.eval_count : data.usage?.completion_tokens;
        if (
          typeof input === 'number' &&
          typeof output === 'number' &&
          Number.isSafeInteger(input) &&
          Number.isSafeInteger(output) &&
          input >= 0 &&
          output >= 0
        )
          yield {
            type: 'usage',
            usage: { inputTokens: input, outputTokens: output, totalTokens: input + output },
          };
        if (protocol === 'ollama' && data.done === true) {
          complete = true;
          break;
        }
      }
      if (chunk.done) {
        if (!complete) throw new LLMGatewayError('invalid_response', false);
        break;
      }
    }
  } catch (error) {
    if (isAborted(signal)) throw new LLMGatewayError('cancelled', false);
    if (timedOut) throw new LLMGatewayError('timeout', true);
    if (error instanceof LLMGatewayError) throw error;
    throw new LLMGatewayError(
      error instanceof SyntaxError ? 'invalid_response' : 'unavailable',
      !(error instanceof SyntaxError)
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    controller.abort();
    await reader?.cancel().catch(() => undefined);
    reader?.releaseLock();
  }
}

export async function gatewayFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    const response = await fetch(url, init);
    if (!response.ok)
      throw new LLMGatewayError(
        response.status === 429
          ? 'rate_limit'
          : response.status === 401 || response.status === 403
            ? 'authentication'
            : 'unavailable',
        response.status === 429 || response.status >= 500
      );
    return response;
  } catch (error) {
    if (error instanceof LLMGatewayError) throw error;
    if (init.signal?.aborted === true)
      throw new LLMGatewayError(
        init.signal.reason instanceof Error && init.signal.reason.name === 'TimeoutError'
          ? 'timeout'
          : 'cancelled',
        false
      );
    throw new LLMGatewayError('unavailable', true);
  }
}
