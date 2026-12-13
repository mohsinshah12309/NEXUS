import { expect, it, vi } from 'vitest';

import { asAgentId, type PostgresKnowledgeStore } from '@nexus/shared';
import { createDefaultToolRegistry } from '@nexus/tool-registry';

import { configureKnowledgeTools } from './activities/knowledge-tools';
import { RuntimeToolAuthorization } from './activities/runtime-tool-authorization';
it('retrieval grants are current, incident-bound and denied after tool scope or policy revocation', async () => {
  const tool = createDefaultToolRegistry().get('read-runbooks');
  if (tool === undefined) throw new Error('fixture');
  const snapshot = {
    toolPermissions: ['read-runbooks'],
    scopes: ['resource:runbooks', 'resource:api', 'resource:payroll'],
    explicitlyDenied: false,
    approvalValid: false,
    policies: [],
  };
  const load = vi.fn().mockResolvedValue(snapshot);
  const auth = new RuntimeToolAuthorization({ load });
  const input = {
    organizationId: 'org',
    executionId: 'exec',
    incidentId: 'incident',
    agentId: 'agent',
    title: 'outage',
    description: 'failure',
    severity: 'high' as const,
    affectedServices: ['api'],
  };
  await auth.run(input, async () => {
    expect(await auth.currentRetrievalResources(tool.definition)).toEqual(['api']);
    load.mockResolvedValue({ ...snapshot, scopes: ['resource:api'] });
    expect(await auth.currentRetrievalResources(tool.definition)).toEqual([]);
    load.mockResolvedValue({ ...snapshot, explicitlyDenied: true });
    expect(await auth.currentRetrievalResources(tool.definition)).toEqual([]);
  });
});
it('wires real runbook matches and denies missing trusted tenant before querying', async () => {
  const search = vi
    .fn()
    .mockResolvedValue([{ title: 'Guide', path: 'git/rev1', summary: 'evidence' }]);
  const store = { search } as unknown as PostgresKnowledgeStore;
  const resources = vi.fn().mockResolvedValue(['api']);
  let tenant: string | undefined = 'org';
  const tool = configureKnowledgeTools(
    createDefaultToolRegistry(),
    store,
    () => tenant,
    resources
  ).get('read-runbooks');
  if (tool === undefined) throw new Error('fixture');
  const call = {
    id: 'call',
    idempotencyKey: 'key',
    agentId: asAgentId('agent'),
    toolId: tool.definition.id,
    input: { query: 'database' },
    requestedAt: new Date(),
  };
  expect(await tool.execute(call)).toMatchObject({
    ok: true,
    output: { matches: [{ summary: 'evidence' }] },
  });
  expect(search).toHaveBeenCalledWith('org', 'database', expect.any(Function), 5, undefined);
  tenant = undefined;
  expect(await tool.execute(call)).toMatchObject({ ok: false, code: 'RETRIEVAL_DENIED' });
  expect(search).toHaveBeenCalledOnce();
});
