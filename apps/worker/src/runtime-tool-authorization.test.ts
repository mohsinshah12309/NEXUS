import { describe, expect, it, vi } from 'vitest';

import { asAgentId, type ToolCall, type ToolResult } from '@nexus/shared';
import { ToolRegistry, createDefaultToolRegistry } from '@nexus/tool-registry';

import {
  type RuntimePermissionSnapshot,
  RuntimeToolAuthorization,
} from './activities/runtime-tool-authorization';

const input = {
  organizationId: 'tenant',
  executionId: 'execution',
  incidentId: 'incident',
  agentId: 'agent',
  title: 'Test',
  description: 'test',
  severity: 'high' as const,
  affectedServices: ['api'],
};
const allowed: RuntimePermissionSnapshot = {
  toolPermissions: ['read-logs', 'restart-service'],
  scopes: ['resource:api'],
  explicitlyDenied: false,
  approvalValid: true,
  policies: [],
};
function setup(name = 'read-logs'): {
  authorization: RuntimeToolAuthorization;
  call: ToolCall;
  invoke: (mutating?: boolean) => Promise<ToolResult>;
  execute: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
} {
  const original = createDefaultToolRegistry().get(name);
  if (original === undefined) throw new Error('Fixture tool missing');
  const execute = vi.fn(async (call: ToolCall): Promise<ToolResult> => ({
    ok: true,
    callId: call.id,
    toolId: call.toolId,
    output: { ok: true },
    durationMs: 0,
  }));
  const registry = new ToolRegistry();
  registry.register({ definition: original.definition, execute });
  const load = vi.fn().mockResolvedValue(allowed);
  const authorization = new RuntimeToolAuthorization({ load });
  const guarded = authorization.wrap(registry).get(name);
  if (guarded === undefined) throw new Error('Guarded fixture missing');
  const call: ToolCall = {
    id: 'call',
    idempotencyKey: 'key',
    agentId: asAgentId('agent'),
    toolId: original.definition.id,
    input: { service: 'api' },
    requestedAt: new Date(),
  };
  return {
    authorization,
    call,
    execute,
    load,
    invoke: (mutating = false): Promise<ToolResult> =>
      authorization.run(input, () => guarded.execute(call), mutating),
  };
}

describe('Phase 77 runtime tool authorization', () => {
  it('rechecks grants on each call and honors revocation between calls', async () => {
    const fixture = setup();
    fixture.load
      .mockResolvedValueOnce(allowed)
      .mockResolvedValueOnce({ ...allowed, explicitlyDenied: true });
    expect((await fixture.invoke()).ok).toBe(true);
    expect((await fixture.invoke()).ok).toBe(false);
    expect(fixture.load).toHaveBeenCalledTimes(2);
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });
  it.each([
    { scopes: ['resource:other'] },
    { toolPermissions: [] },
    { explicitlyDenied: true },
    {
      policies: [
        {
          id: 'deny',
          name: 'Denied',
          description: 'Test',
          effect: 'deny',
          priority: 100,
          condition: { action: 'read-logs' },
        },
      ],
    },
  ])('denies unauthorized resources, grants or organization policies %j', async (patch) => {
    const fixture = setup();
    fixture.load.mockResolvedValue({ ...allowed, ...patch });
    expect((await fixture.invoke()).ok).toBe(false);
    expect(fixture.execute).not.toHaveBeenCalled();
  });
  it('does not let diagnostic stages invoke mutation tools even with approval', async () => {
    const fixture = setup('restart-service');
    expect((await fixture.invoke()).ok).toBe(false);
    expect(fixture.execute).not.toHaveBeenCalled();
    expect((await fixture.invoke(true)).ok).toBe(true);
  });
  it('rejects revoked approval immediately before a mutating call', async () => {
    const fixture = setup('restart-service');
    fixture.load.mockResolvedValue({ ...allowed, approvalValid: false });
    expect((await fixture.invoke(true)).ok).toBe(false);
    expect(fixture.execute).not.toHaveBeenCalled();
  });
  it('fails closed on authority outages and missing agents', async () => {
    const fixture = setup();
    fixture.load
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValueOnce(undefined);
    expect((await fixture.invoke()).ok).toBe(false);
    expect((await fixture.invoke()).ok).toBe(false);
    expect(fixture.execute).not.toHaveBeenCalled();
  });
  it('isolates simultaneous execution contexts', async () => {
    const registry = createDefaultToolRegistry();
    const observed: string[] = [];
    const authorization = new RuntimeToolAuthorization({
      load: async (context): Promise<RuntimePermissionSnapshot> => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        observed.push(context.organizationId);
        return allowed;
      },
    });
    const guarded = authorization.wrap(registry).get('read-logs');
    if (guarded === undefined) throw new Error('missing tool');
    await Promise.all(
      ['a', 'b'].map((organizationId) =>
        authorization.run({ ...input, organizationId }, () =>
          guarded.execute({
            id: organizationId,
            idempotencyKey: organizationId,
            toolId: guarded.definition.id,
            agentId: asAgentId('agent'),
            input: { service: 'api' },
            requestedAt: new Date(),
          })
        )
      )
    );
    expect(observed.sort()).toEqual(['a', 'b']);
  });
});

describe('resource attribute enforcement', () => {
  it.each([
    { service: 'other' },
    { service: 'api', organizationId: 'other-tenant' },
    { service: 'api', environment: 'unknown' },
    { service: 'api', resource: 'other' },
  ])('denies resource boundary bypass even with wildcard grants: %j', async (values) => {
    const fixture = setup();
    fixture.load.mockResolvedValue({ ...allowed, scopes: ['resource:*'] });
    Object.assign(fixture.call, { input: values });
    expect((await fixture.invoke()).ok).toBe(false);
    expect(fixture.execute).not.toHaveBeenCalled();
  });
});
