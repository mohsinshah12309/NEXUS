// eslint-disable-next-line import/no-unresolved -- SDK export map is verified by TypeScript and transport integration tests.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
// eslint-disable-next-line import/no-unresolved -- SDK export map is verified by TypeScript and transport integration tests.
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
// eslint-disable-next-line import/no-unresolved -- SDK export map is verified by TypeScript and transport integration tests.
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js';
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation/types.js';
import { z } from 'zod';

import { injectW3CTraceHeaders } from '@nexus/observability';
import { createEgressFetch, type Tool, type ToolCall, type ToolResult } from '@nexus/shared';
import type { ToolRegistry, RegisteredTool } from '@nexus/tool-registry';
import { validateAgainstJsonSchema } from '@nexus/tool-registry';

import { resolveToolCredential } from './secrets';

const ConnectionSchema = z
  .object({
    organizationId: z.string().min(1),
    toolName: z.string().min(1),
    remoteName: z.string().min(1),
    endpoint: z.string().url(),
    tokenEnv: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]*$/)
      .optional(),
    secretRef: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(100).max(60000).default(10000),
  })
  .strict()
  .refine(
    (v) => (v.tokenEnv === undefined) !== (v.secretRef === undefined),
    'Exactly one credential reference required'
  );
export type McpConnection = z.infer<typeof ConnectionSchema>;

export function createMcpTool(
  definition: Tool,
  resolve: () =>
    | { connection: McpConnection; token: string }
    | undefined
    | Promise<{ connection: McpConnection; token: string } | undefined>,
  options: { allowLocalHttp?: boolean } = {}
): RegisteredTool {
  return {
    definition: { ...definition, provider: 'mcp' },
    execute: async (call: ToolCall): Promise<ToolResult> => {
      const started = Date.now();
      let client: Client | undefined;
      let code = 'MCP_CONFIGURATION';
      try {
        const configured = await resolve();
        if (configured === undefined || configured.token.trim() === '') throw new Error();
        const { connection, token } = configured;
        const endpoint = new URL(connection.endpoint);
        const localHttp =
          options.allowLocalHttp === true &&
          endpoint.protocol === 'http:' &&
          ['127.0.0.1', '[::1]'].includes(endpoint.hostname);
        if (
          (!localHttp && endpoint.protocol !== 'https:') ||
          endpoint.username !== '' ||
          endpoint.password !== '' ||
          endpoint.hash !== '' ||
          endpoint.search !== ''
        )
          throw new Error();
        code = 'MCP_INPUT_INVALID';
        if (!validateAgainstJsonSchema(definition.inputSchema, call.input).valid) throw new Error();
        const signal = AbortSignal.timeout(connection.timeoutMs);
        const requestOptions = { signal, timeout: connection.timeoutMs };
        const transport = new StreamableHTTPClientTransport(endpoint, {
          requestInit: {
            headers: { ...injectW3CTraceHeaders(), Authorization: `Bearer ${token}` },
          },
          // Pin all HTTP requests to this endpoint; never forward credentials through redirects.
          fetch: (url, init): Promise<Response> =>
            (localHttp ? fetch : createEgressFetch([endpoint.origin]))(url, {
              ...init,
              redirect: 'error',
              signal,
            }),
        });
        client = new Client({ name: 'nexus-worker', version: '1.0.0' });
        code = 'MCP_TRANSPORT_FAILURE';
        await client.connect(transport, requestOptions);
        code = 'MCP_CAPABILITY_MISMATCH';
        if (client.getServerCapabilities()?.tools === undefined) throw new Error();
        const catalogue = await client.listTools({}, requestOptions);
        const remote = catalogue.tools.find((tool) => tool.name === connection.remoteName);
        if (remote === undefined) throw new Error();
        code = 'MCP_SCHEMA_MISMATCH';
        const validator = new AjvJsonSchemaValidator();
        if (!validator.getValidator(remote.inputSchema as JsonSchemaType)(call.input).valid)
          throw new Error();
        code = 'MCP_TOOL_FAILURE';
        const result = await client.callTool(
          {
            name: connection.remoteName,
            arguments: call.input as Record<string, unknown>,
            _meta: { 'nexus/idempotencyKey': call.idempotencyKey },
          },
          undefined,
          requestOptions
        );
        if (result.isError === true) throw new Error();
        code = 'MCP_OUTPUT_INVALID';
        // Require structured output; never turn untrusted prose into execution instructions.
        const output = result.structuredContent;
        if (!validateAgainstJsonSchema(definition.outputSchema, output).valid) throw new Error();
        if (JSON.stringify(output).length > 1_000_000) throw new Error();
        return {
          ok: true,
          callId: call.id,
          toolId: call.toolId,
          output,
          durationMs: Date.now() - started,
        };
      } catch {
        // Remote errors may contain credentials or source data. Persist only a stable code.
        return {
          ok: false,
          callId: call.id,
          toolId: call.toolId,
          error: code,
          code,
          retryable: false,
          durationMs: Date.now() - started,
        };
      } finally {
        await client?.close().catch(() => undefined);
      }
    },
  };
}

export function configureMcpTools(
  registry: ToolRegistry,
  env: Readonly<Record<string, string | undefined>>,
  organizationId: () => string | undefined
): ToolRegistry {
  const connections = z
    .array(ConnectionSchema)
    .parse(JSON.parse(env['MCP_TOOL_CONNECTIONS_JSON'] ?? '[]'));
  const keys = new Set<string>();
  for (const entry of connections) {
    const key = JSON.stringify([entry.organizationId, entry.toolName]);
    if (keys.has(key) || registry.get(entry.toolName) === undefined)
      throw new Error('Invalid MCP tool mapping');
    keys.add(key);
  }
  for (const name of new Set(connections.map((entry) => entry.toolName))) {
    const registered = registry.get(name);
    if (registered === undefined) throw new Error('Unknown MCP tool');
    registry.register(
      createMcpTool(registered.definition, async () => {
        const connection = connections.find(
          (entry) => entry.toolName === name && entry.organizationId === organizationId()
        );
        if (connection === undefined) return undefined;
        return {
          connection,
          token: await resolveToolCredential(env, connection.organizationId, connection),
        };
      })
    );
  }
  return registry;
}
