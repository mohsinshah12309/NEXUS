import { expect, it, vi } from 'vitest';

import { getGlobalTraceStore } from '@nexus/observability';
import { asAgentId, type ToolCall, type ToolResult } from '@nexus/shared';
import { ToolRegistry, createDefaultToolRegistry } from '@nexus/tool-registry';

import { configureCircuitTools } from './activities/circuit-tools';
import { RuntimeToolAuthorization } from './activities/runtime-tool-authorization';
it('isolates tool circuits by tenant and rechecks authorization before open-circuit denial', async () => {
  const original = createDefaultToolRegistry().get('read-logs');
  if (original === undefined) throw new Error('Missing fixture');
  const execute = vi.fn(async (call: ToolCall): Promise<ToolResult> => ({
    ok: false,
    callId: call.id,
    toolId: call.toolId,
    error: 'timeout',
    retryable: true,
    durationMs: 1,
  }));
  const registry = new ToolRegistry();
  registry.register({ definition: original.definition, execute });
  const grants = {
      toolPermissions: ['read-logs'],
      scopes: ['resource:api'],
      explicitlyDenied: false,
      approvalValid: true,
      policies: [],
    },
    load = vi.fn().mockResolvedValue(grants);
  const authorization = new RuntimeToolAuthorization({ load });
  let now = 0;
  const tool = authorization
    .wrap(
      configureCircuitTools(registry, () => authorization.currentOrganizationId(), {
        threshold: 1,
        cooldownMs: 10,
        now: () => now,
      })
    )
    .get('read-logs');
  if (tool === undefined) throw new Error('Missing wrapped tool');
  const call: ToolCall = {
    id: 'call',
    idempotencyKey: 'key',
    agentId: asAgentId('agent'),
    toolId: original.definition.id,
    input: { service: 'api' },
    requestedAt: new Date(),
  };
  const invoke = (org: string): Promise<ToolResult> =>
    authorization.run(
      {
        organizationId: org,
        executionId: 'circuit-' + org,
        incidentId: 'incident',
        agentId: 'agent',
        title: 'test',
        description: 'test',
        severity: 'low',
        affectedServices: ['api'],
      },
      () => tool.execute(call)
    );
  expect((await invoke('a')).ok).toBe(false);
  expect(await invoke('a')).toMatchObject({ code: 'CIRCUIT_OPEN' });
  expect(execute).toHaveBeenCalledTimes(1);
  load.mockResolvedValueOnce({ ...grants, explicitlyDenied: true });
  expect(await invoke('a')).toMatchObject({ code: 'AUTHORIZATION_DENIED' });
  await invoke('b');
  expect(execute).toHaveBeenCalledTimes(2);
  now = 10;
  execute.mockImplementation(async (value): Promise<ToolResult> => ({
    ok: true,
    callId: value.id,
    toolId: value.toolId,
    output: { healthy: true },
    durationMs: 1,
  }));
  expect((await invoke('a')).ok).toBe(true);
  expect(execute).toHaveBeenCalledTimes(3);
  expect(
    getGlobalTraceStore()
      .getSpansByExecutionId('circuit-a')
      .some((span) => span.name === 'dependency.circuit.transition')
  ).toBe(true);
});
