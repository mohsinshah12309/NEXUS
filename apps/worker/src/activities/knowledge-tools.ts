import type { PostgresKnowledgeStore, Tool, ToolResult } from '@nexus/shared';
import { ToolRegistry, validateAgainstJsonSchema } from '@nexus/tool-registry';
export function configureKnowledgeTools(
  registry: ToolRegistry,
  store: PostgresKnowledgeStore | undefined,
  organizationId: () => string | undefined,
  resources: (tool: Tool) => Promise<readonly string[]>,
  agentId: () => string | undefined = () => undefined
): ToolRegistry {
  if (store === undefined) return registry;
  const result = new ToolRegistry();
  for (const definition of registry.list()) {
    const registered = registry.get(definition.id);
    if (registered === undefined) continue;
    if (definition.name !== 'read-runbooks') {
      result.register(registered);
      continue;
    }
    result.register({
      definition,
      execute: async (call): Promise<ToolResult> => {
        const start = Date.now();
        const fail = (code: string): ToolResult => ({
          ok: false,
          callId: call.id,
          toolId: call.toolId,
          error: 'Knowledge retrieval unavailable',
          code,
          retryable: false,
          durationMs: Date.now() - start,
        });
        const tenant = organizationId();
        if (
          tenant === undefined ||
          !validateAgainstJsonSchema(definition.inputSchema, call.input).valid
        )
          return fail('RETRIEVAL_DENIED');
        const input = call.input as { query: string; limit?: number };
        try {
          const matches = await store.search(
            tenant,
            input.query,
            () => resources(definition),
            input.limit ?? 5,
            agentId()
          );
          return {
            ok: true,
            callId: call.id,
            toolId: call.toolId,
            output: { matches },
            durationMs: Date.now() - start,
          };
        } catch {
          return fail('RETRIEVAL_UNAVAILABLE');
        }
      },
    });
  }
  return result;
}
