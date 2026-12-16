import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import type { ToolResult } from '@nexus/shared';
import type { ToolRegistry } from '@nexus/tool-registry';
import { validateAgainstJsonSchema } from '@nexus/tool-registry';

const Config = z
  .object({
    organizationId: z.string().min(1),
    toolName: z.string().min(1),
    image: z.string().regex(/^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$/),
    command: z.array(z.string().max(4096)).min(1).max(32),
    timeoutMs: z.number().int().min(100).max(60000).default(10000),
  })
  .strict();
export type SandboxConfig = z.infer<typeof Config>;
export type DockerCommand = (
  args: readonly string[],
  input: string,
  timeoutMs: number
) => Promise<string>;
export const executeDocker: DockerCommand = (args, input, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn('docker', [...args], {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let size = 0,
      failed = false;
    const fail = (): void => {
      if (!failed) {
        failed = true;
        child.kill();
        reject(new Error('SANDBOX_EXECUTION_FAILED'));
      }
    };
    const timer = setTimeout(fail, timeoutMs);
    child.on('error', fail);
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1000000) fail();
      else chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1000000) fail();
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (failed) return;
      if (code !== 0) reject(new Error('SANDBOX_EXECUTION_FAILED'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    child.stdin.end(input);
  });
export async function runContainerSandbox(
  raw: SandboxConfig,
  input: unknown,
  docker: DockerCommand = executeDocker
): Promise<unknown> {
  const config = Config.parse(raw),
    body = JSON.stringify(input);
  if (body === undefined || Buffer.byteLength(body) > 65536)
    throw new Error('SANDBOX_INPUT_INVALID');
  const name = 'nexus-sandbox-' + randomUUID();
  try {
    await docker(
      [
        'create',
        '--name',
        name,
        '--pull=never',
        '--network=none',
        '--read-only',
        '--user=65532:65532',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--cpus=1',
        '--memory=128m',
        '--memory-swap=128m',
        '--pids-limit=32',
        '--ulimit=nofile=64:64',
        '--tmpfs=/tmp:rw,noexec,nosuid,size=16m',
        '--log-driver=none',
        '-i',
        '--entrypoint',
        config.command[0] ?? '',
        config.image,
        ...config.command.slice(1),
      ],
      '',
      15000
    );
    const output = await docker(
      ['start', '--attach', '--interactive', name],
      body + '\n',
      config.timeoutMs
    );
    return JSON.parse(output) as unknown;
  } finally {
    // The generated name is the only cleanup target; never remove arbitrary containers.
    await docker(['rm', '--force', name], '', 15000);
  }
}
const binding = z.object({
  apiVersion: z.literal(1),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  organizationId: z.string().min(1),
  toolName: z.string().min(1),
  permissions: z.tuple([z.string()]),
});
export const PluginManifest = z
  .discriminatedUnion('state', [
    binding
      .extend({
        state: z.literal('enabled'),
        runtime: Config.omit({ organizationId: true, toolName: true }),
      })
      .strict(),
    binding.extend({ state: z.enum(['disabled', 'uninstalled']) }).strict(),
  ])
  .refine((m) => m.permissions[0] === 'tool:' + m.toolName);
export function pluginMappings(
  raw: string
): Array<{ organizationId: string; toolName: string; runtime: SandboxConfig | undefined }> {
  return z
    .array(PluginManifest)
    .max(1000)
    .parse(JSON.parse(raw))
    .map((m) => ({
      organizationId: m.organizationId,
      toolName: m.toolName,
      runtime:
        m.state === 'enabled'
          ? { ...m.runtime, organizationId: m.organizationId, toolName: m.toolName }
          : undefined,
    }));
}
export function configureSandboxTools(
  registry: ToolRegistry,
  env: Readonly<Record<string, string | undefined>>,
  organizationId: () => string | undefined
): ToolRegistry {
  const legacy = z
    .array(Config)
    .max(1000)
    .parse(JSON.parse(env['SANDBOX_TOOLS_JSON'] ?? '[]'));
  const mappings = [
    ...legacy.map((runtime) => ({ ...runtime, runtime })),
    ...pluginMappings(env['NEXUS_PLUGINS_JSON'] ?? '[]'),
  ];
  const keys = mappings.map((m) => JSON.stringify([m.organizationId, m.toolName]));
  if (new Set(keys).size !== keys.length) throw new Error('Duplicate sandbox mapping');
  for (const name of new Set(mappings.map((m) => m.toolName))) {
    const original = registry.get(name);
    if (original === undefined) throw new Error('Unknown sandbox tool');
    registry.register({
      definition: original.definition,
      execute: async (call): Promise<ToolResult> => {
        const start = Date.now();
        try {
          const config = mappings.find(
            (m) => m.toolName === name && m.organizationId === organizationId()
          );
          if (
            config?.runtime === undefined ||
            !validateAgainstJsonSchema(original.definition.inputSchema, call.input).valid
          )
            throw new Error();
          const output = await runContainerSandbox(config.runtime, call.input);
          if (!validateAgainstJsonSchema(original.definition.outputSchema, output).valid)
            throw new Error();
          return {
            ok: true,
            callId: call.id,
            toolId: call.toolId,
            output,
            durationMs: Date.now() - start,
          };
        } catch {
          return {
            ok: false,
            callId: call.id,
            toolId: call.toolId,
            code: 'SANDBOX_DENIED_OR_FAILED',
            error: 'SANDBOX_DENIED_OR_FAILED',
            retryable: false,
            durationMs: Date.now() - start,
          };
        }
      },
    });
  }
  return registry;
}
