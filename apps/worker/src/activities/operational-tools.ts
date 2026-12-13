import { createHash } from 'node:crypto';

import { z } from 'zod';

import { injectW3CTraceHeaders } from '@nexus/observability';
import { createEgressFetch, type ToolResult } from '@nexus/shared';
import {
  createDefaultToolRegistry,
  ToolRegistry,
  validateAgainstJsonSchema,
} from '@nexus/tool-registry';

import { resolveToolCredential } from './secrets';

const SourceSchema = z
  .object({
    organizationId: z.string().min(1),
    service: z.string().min(1),
    toolName: z.enum(['read-logs', 'read-deployments']),
    sourceId: z.string().min(1).max(100),
    endpoint: z.string().url(),
    tokenEnv: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]*$/)
      .optional(),
    secretRef: z.string().min(1).optional(),
  })
  .strict()
  .refine(
    (v) => (v.tokenEnv === undefined) !== (v.secretRef === undefined),
    'Exactly one credential reference required'
  );

async function readBoundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new Error('Empty response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 1_000_000) throw new Error('Response too large');
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

/** Production registry: absent adapters never produce simulated success. */
export function createOperationalToolRegistry(
  env: Readonly<Record<string, string | undefined>>,
  organizationId: () => string | undefined,
  options: { allowLocalHttp?: boolean; request?: typeof fetch } = {}
): ToolRegistry {
  const sources = z
    .array(SourceSchema)
    .max(1000)
    .parse(JSON.parse(env['DIAGNOSTIC_SOURCES_JSON'] ?? '[]'));
  const keys = sources.map((entry) =>
    JSON.stringify([entry.organizationId, entry.service, entry.toolName])
  );
  if (new Set(keys).size !== keys.length) throw new Error('Duplicate diagnostic source');
  for (const source of sources) {
    const url = new URL(source.endpoint);
    const localHttp =
      options.allowLocalHttp === true &&
      url.protocol === 'http:' &&
      ['127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      (!localHttp && url.protocol !== 'https:') ||
      url.username !== '' ||
      url.password !== '' ||
      url.search !== '' ||
      url.hash !== ''
    ) {
      throw new Error('Diagnostic sources require HTTPS without credentials, queries or fragments');
    }
  }
  const request =
    options.request ??
    (options.allowLocalHttp === true
      ? fetch
      : createEgressFetch(sources.map((source) => new URL(source.endpoint).origin)));
  const registry = new ToolRegistry();
  for (const builtin of createDefaultToolRegistry().list()) {
    registry.register({
      definition: {
        ...builtin,
        outputSchema: {
          ...builtin.outputSchema,
          properties: {
            ...builtin.outputSchema.properties,
            source: {
              type: 'object',
              required: ['id', 'observedAt', 'sha256'],
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                observedAt: { type: 'string', format: 'date-time' },
                sha256: { type: 'string' },
              },
            },
          },
        },
      },
      execute: async (call): Promise<ToolResult> => {
        const start = Date.now();
        const failure = (code: string): ToolResult => ({
          ok: false,
          callId: call.id,
          toolId: call.toolId,
          code,
          error: code,
          retryable: false,
          durationMs: Date.now() - start,
        });
        if (!validateAgainstJsonSchema(builtin.inputSchema, call.input).valid)
          return failure('TOOL_INPUT_INVALID');
        const input = call.input as Record<string, unknown>;
        const source = sources.find(
          (entry) =>
            entry.organizationId === organizationId() &&
            entry.service === input['service'] &&
            entry.toolName === builtin.name
        );
        if (source === undefined) return failure('TOOL_NOT_CONFIGURED');
        let token: string;
        try {
          token = await resolveToolCredential(env, source.organizationId, source);
        } catch {
          return failure('TOOL_CREDENTIAL_UNAVAILABLE');
        }
        try {
          const url = new URL(source.endpoint);
          // The endpoint itself is scoped by operator configuration. Only schema-validated filters are forwarded.
          for (const key of ['level', 'limit', 'environment']) {
            const value = input[key];
            if (typeof value === 'string' || typeof value === 'number')
              url.searchParams.set(key, String(value));
          }
          const response = await request(url, {
            method: 'GET',
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
            headers: {
              ...injectW3CTraceHeaders(),
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
            },
          });
          if (
            !response.ok ||
            !(response.headers.get('content-type') ?? '').includes('application/json')
          ) {
            await response.body?.cancel();
            return failure('TOOL_SOURCE_UNAVAILABLE');
          }
          const output = await readBoundedJson(response);
          if (!validateAgainstJsonSchema(builtin.outputSchema, output).valid)
            return failure('TOOL_OUTPUT_INVALID');
          const evidence = output as Record<string, unknown>;
          if (evidence['service'] !== source.service) return failure('TOOL_RESOURCE_MISMATCH');
          return {
            ok: true,
            callId: call.id,
            toolId: call.toolId,
            output: {
              ...evidence,
              source: {
                id: source.sourceId,
                observedAt: new Date().toISOString(),
                sha256: createHash('sha256').update(JSON.stringify(evidence)).digest('hex'),
              },
            },
            durationMs: Date.now() - start,
          };
        } catch {
          return failure('TOOL_SOURCE_UNAVAILABLE');
        }
      },
    });
  }
  return registry;
}
