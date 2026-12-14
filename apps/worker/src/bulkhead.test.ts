import { expect, it, vi } from 'vitest';

import { Observability } from '@nexus/observability';
import {
  Bulkhead,
  BulkheadFullError,
  asAgentId,
  type ToolCall,
  type ToolResult,
} from '@nexus/shared';
import { createDefaultToolRegistry, ToolRegistry } from '@nexus/tool-registry';

import { BulkheadLLMProvider, configureBulkheadTools } from './activities/bulkhead';
it('rejects model calls before provider work and isolates tenant capacity', async () => {
  let release: () => void = () => undefined;
  let startedResolve: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    startedResolve = resolve;
  });
  const complete = vi.fn(async () => {
    startedResolve();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return { content: 'ok', provider: 'fixture' };
  });
  const b = new Bulkhead({ perTenant: 1, llm: 2, tool: 1 });
  const p = new BulkheadLLMProvider({ name: 'fixture', generate: vi.fn(), complete }, b);
  const o = new Observability();
  const first = o.withAgentContext({ organizationId: 'a', executionId: 'e' }, () =>
    p.generate('one')
  );
  await started;
  await expect(
    o.withAgentContext({ organizationId: 'a', executionId: 'f' }, () => p.generate('two'))
  ).rejects.toBeInstanceOf(BulkheadFullError);
  expect(complete).toHaveBeenCalledTimes(1);
  release();
  await first;
  expect(b.snapshot().llm).toBe(0);
  await expect(p.generate('missing context')).rejects.toThrow('tenant context');
});
it('bounds tool execution and allows recovery after capacity is released', async () => {
  const original = createDefaultToolRegistry().get('read-logs');
  if (original === undefined) throw new Error('Missing fixture');
  let release: () => void = () => undefined;
  let startedResolve: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    startedResolve = resolve;
  });
  const execute = vi.fn(async (call: ToolCall): Promise<ToolResult> => {
    startedResolve();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return { ok: true, callId: call.id, toolId: call.toolId, output: { ok: true }, durationMs: 0 };
  });
  const registry = new ToolRegistry();
  registry.register({ definition: original.definition, execute });
  const b = new Bulkhead({ perTenant: 1, llm: 1, tool: 1 });
  const tool = configureBulkheadTools(registry, b, () => 'a').get('read-logs');
  if (tool === undefined) throw new Error('Missing wrapped fixture');
  const call: ToolCall = {
    id: 'c',
    idempotencyKey: 'k',
    agentId: asAgentId('a'),
    toolId: original.definition.id,
    input: { service: 'api' },
    requestedAt: new Date(),
  };
  const first = tool.execute(call);
  await started;
  expect(await tool.execute(call)).toMatchObject({
    ok: false,
    code: 'BULKHEAD_FULL',
    retryable: true,
  });
  expect(execute).toHaveBeenCalledTimes(1);
  release();
  await first;
  expect(b.snapshot().tool).toBe(0);
});
