import type { LLMProvider, LLMCompletionRequest, LLMCompletionResponse } from '@nexus/ai-core';
import { Observability } from '@nexus/observability';
import { BulkheadFullError, type Bulkhead, type ToolResult } from '@nexus/shared';
import { ToolRegistry } from '@nexus/tool-registry';
export class BulkheadLLMProvider implements LLMProvider {
  readonly name: string;
  private readonly observability = new Observability();
  constructor(
    private readonly provider: LLMProvider,
    private readonly bulkhead: Bulkhead
  ) {
    this.name = provider.name;
  }
  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const org = this.observability.getActiveContext()?.organizationId;
    if (org === undefined) throw new Error('Model bulkhead requires tenant context');
    const { result } = await this.observability.withExecutionSpan(
      'dependency.bulkhead',
      {},
      async (span) => {
        span.setAttributes({ 'dependency.kind': 'llm' });
        return this.bulkhead.run(
          org,
          'llm',
          async () => {
            if (this.provider.complete === undefined)
              throw new Error('Completion capability unavailable');
            return this.provider.complete(request);
          },
          request.signal
        );
      }
    );
    return result;
  }
  async generate(prompt: string, config?: Parameters<LLMProvider['generate']>[1]): Promise<string> {
    return (await this.complete({ prompt, config })).content;
  }
}
export function configureBulkheadTools(
  registry: ToolRegistry,
  bulkhead: Bulkhead,
  organizationId: () => string | undefined
): ToolRegistry {
  const wrapped = new ToolRegistry();
  for (const definition of registry.list()) {
    const registered = registry.get(definition.id);
    if (registered === undefined) continue;
    wrapped.register({
      definition,
      execute: async (call): Promise<ToolResult> => {
        const org = organizationId();
        if (org === undefined)
          return {
            ok: false,
            callId: call.id,
            toolId: call.toolId,
            error: 'Tenant context unavailable',
            code: 'AUTHORIZATION_DENIED',
            retryable: false,
            durationMs: 0,
          };
        try {
          return await bulkhead.run(org, 'tool', () => registered.execute(call));
        } catch (error) {
          if (error instanceof BulkheadFullError)
            return {
              ok: false,
              callId: call.id,
              toolId: call.toolId,
              error: 'Tool concurrency capacity exhausted',
              code: 'BULKHEAD_FULL',
              retryable: true,
              durationMs: 0,
            };
          throw error;
        }
      },
    });
  }
  return wrapped;
}
