import { describe, expect, it, vi } from 'vitest';

import {
  type McpAuditEntry,
  NEXUS_MCP_READONLY_TOOLS,
  NexusMcpController,
  createHttpMcpDataProvider,
  extractMcpApiKey,
  verifyMcpApiKey,
} from './server';

describe('Phase 55 NEXUS MCP Server tests', () => {
  it('exposes the 4 read-only tools, enforces API key headers, blocks mutations & logs audit entries', async () => {
    const audits: McpAuditEntry[] = [];
    const controller = new NexusMcpController({
      apiBaseUrl: 'http://localhost:3001/api/v1',
      expectedApiKey: 'nxs-mcp-secret-key',
      readOnly: true,
      onAuditLog: (entry) => {
        audits.push(entry);
      },
      dataProvider: {
        listExecutions: async ({ limit }) => ({ items: [{ id: 'exec-1', limit }] }),
        inspectExecution: async (id) => ({ id, status: 'completed' }),
        listAgents: async ({ status }) => ({
          items: [{ name: 'triage', status: status ?? 'all' }],
        }),
        listPendingApprovals: async (limit) => ({ items: [{ id: 'apr-1', limit }] }),
      },
    });

    expect(NEXUS_MCP_READONLY_TOOLS).toEqual([
      'nexus_executions_list',
      'nexus_executions_inspect',
      'nexus_agents_list',
      'nexus_approvals_pending',
    ]);
    expect(controller.isReadOnly()).toBe(true);

    // Reject missing/invalid API key header
    const unauth = await controller.invokeToolForTest('nexus_executions_list', {});
    expect(unauth.isError).toBe(true);

    // Enforce read-only policy against mutating invocations even with valid key
    const validHeaders = { 'x-nexus-api-key': 'nxs-mcp-secret-key' };
    const blockedMutation = await controller.invokeToolForTest('nexus_mutating_action', {
      headers: validHeaders,
    });
    expect(blockedMutation.isError).toBe(true);

    // Invoke all 4 read-only tools with Bearer header
    const bearerHeaders = { Authorization: 'Bearer nxs-mcp-secret-key' };
    const execList = await controller.invokeToolForTest('nexus_executions_list', {
      headers: bearerHeaders,
      limit: 5,
    });
    expect(execList.isError).toBeUndefined();
    expect(execList.content[0]).toMatchObject({ type: 'text' });

    const inspected = await controller.invokeToolForTest('nexus_executions_inspect', {
      headers: validHeaders,
      executionId: 'exec-42',
    });
    expect(JSON.stringify(inspected)).toContain('exec-42');

    const agents = await controller.invokeToolForTest('nexus_agents_list', {
      headers: validHeaders,
      status: 'production',
    });
    expect(JSON.stringify(agents)).toContain('production');

    const approvals = await controller.invokeToolForTest('nexus_approvals_pending', {
      headers: validHeaders,
      limit: 10,
    });
    expect(JSON.stringify(approvals)).toContain('apr-1');

    // Audit trail recorded all 6 invocations
    expect(audits).toHaveLength(6);
    expect(audits[0]?.outcome).toBe('denied');
    expect(audits[1]?.outcome).toBe('denied');
    expect(audits[2]?.outcome).toBe('allowed');
    expect(extractMcpApiKey(bearerHeaders)).toBe('nxs-mcp-secret-key');
    expect(verifyMcpApiKey({ providedKey: 'wrong', expectedApiKey: 'nxs-mcp-secret-key' })).toBe(
      false
    );
  });

  it('constructs authenticated HTTP calls to NEXUS REST API in createHttpMcpDataProvider', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const provider = createHttpMcpDataProvider({
      apiBaseUrl: 'http://localhost:3001/api/v1/',
      apiKey: 'secret-1',
      fetchImpl: fetchMock,
    });

    await provider.inspectExecution('exec-99');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/executions/exec-99',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ 'X-Nexus-Api-Key': 'secret-1' }),
      })
    );
  });
});
