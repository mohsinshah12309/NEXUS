// eslint-disable-next-line import/no-unresolved -- NodeNext ESM subpath export in @modelcontextprotocol/sdk
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
// eslint-disable-next-line import/no-unresolved -- NodeNext ESM subpath export in @modelcontextprotocol/sdk
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';

import {
  type McpAuditEntry,
  NEXUS_MCP_ACTION_TOOLS,
  NEXUS_MCP_APP_MIME_TYPE,
  NEXUS_MCP_APP_RESOURCE_URI,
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
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () =>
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

    await provider.listPendingApprovals(15);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/approvals/pending?limit=15',
      expect.objectContaining({ method: 'GET' })
    );

    await provider.triggerIncident?.({
      title: 'Redis latency spike',
      severity: 'high',
      description: 'p99 exceeded 800ms',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/incidents',
      expect.objectContaining({ method: 'POST' })
    );

    await provider.decideApproval?.({
      approvalId: 'apr-77',
      decision: 'approve',
      comment: 'Verified safe',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3001/api/v1/approvals/apr-77/decision',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('supports operational action tools with readOnly override and serves MCP App resource & nexus_ops_panel over MCP protocol', async () => {
    const triggerIncident = vi.fn().mockResolvedValue({ incident: { id: 'inc-101' } });
    const decideApproval = vi.fn().mockResolvedValue({ id: 'apr-55', status: 'approved' });
    const validHeaders = { 'x-nexus-api-key': 'nxs-mcp-ops-key' };

    // Read-only mode blocks nexus_incident_trigger & nexus_approval_decide
    const readOnlyController = new NexusMcpController({
      apiBaseUrl: 'http://localhost:3001/api/v1',
      expectedApiKey: 'nxs-mcp-ops-key',
      readOnly: true,
      dataProvider: {
        listExecutions: async () => ({ items: [{ id: 'exec-1', status: 'running' }] }),
        inspectExecution: async (id) => ({ id }),
        listAgents: async () => ({ items: [{ id: 'ag-1', name: 'triage', status: 'production' }] }),
        listPendingApprovals: async () => ({
          items: [{ id: 'apr-55', action: 'restart-service', status: 'pending' }],
        }),
        triggerIncident,
        decideApproval,
      },
    });

    expect(NEXUS_MCP_ACTION_TOOLS).toEqual(['nexus_incident_trigger', 'nexus_approval_decide']);

    const blockedIncident = await readOnlyController.invokeToolForTest('nexus_incident_trigger', {
      headers: validHeaders,
      title: 'Outage',
      severity: 'critical',
      description: 'API 503',
    });
    expect(blockedIncident.isError).toBe(true);
    expect(triggerIncident).not.toHaveBeenCalled();

    // Explicit readOnly: false override permits operational action tools
    const writableController = new NexusMcpController({
      apiBaseUrl: 'http://localhost:3001/api/v1',
      expectedApiKey: 'nxs-mcp-ops-key',
      defaultApiKey: 'nxs-mcp-ops-key',
      readOnly: false,
      dataProvider: {
        listExecutions: async () => ({ items: [{ id: 'exec-1', status: 'running' }] }),
        inspectExecution: async (id) => ({ id }),
        listAgents: async () => ({ items: [{ id: 'ag-1', name: 'triage', status: 'production' }] }),
        listPendingApprovals: async () => ({
          items: [{ id: 'apr-55', action: 'restart-service', status: 'pending' }],
        }),
        triggerIncident,
        decideApproval,
      },
    });

    const triggered = await writableController.invokeToolForTest('nexus_incident_trigger', {
      headers: validHeaders,
      title: 'Outage',
      severity: 'critical',
      description: 'API 503',
    });
    expect(triggered.isError).toBeUndefined();
    expect(triggerIncident).toHaveBeenCalledTimes(1);

    const decided = await writableController.invokeToolForTest('nexus_approval_decide', {
      headers: validHeaders,
      approvalId: 'apr-55',
      decision: 'approve',
      comment: 'LGTM',
    });
    expect(decided.isError).toBeUndefined();
    expect(decideApproval).toHaveBeenCalledWith({
      approvalId: 'apr-55',
      decision: 'approve',
      comment: 'LGTM',
    });

    // Verify full MCP SDK resource + tool listing & invocation via InMemoryTransport
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-mcp-client', version: '1.0.0' });
    await writableController.getMcpServer().connect(serverTransport);
    await client.connect(clientTransport);

    try {
      const toolsResult = await client.listTools();
      const opsTool = toolsResult.tools.find((t) => t.name === 'nexus_ops_panel');
      expect(opsTool).toBeDefined();
      expect(opsTool?._meta).toMatchObject({
        ui: { resourceUri: NEXUS_MCP_APP_RESOURCE_URI },
      });

      const resourcesResult = await client.listResources();
      const appResource = resourcesResult.resources.find(
        (r) => r.uri === NEXUS_MCP_APP_RESOURCE_URI
      );
      expect(appResource).toBeDefined();
      expect(appResource?.mimeType).toBe(NEXUS_MCP_APP_MIME_TYPE);

      const readResult = await client.readResource({ uri: NEXUS_MCP_APP_RESOURCE_URI });
      const firstContent = readResult.contents[0];
      expect(firstContent?.mimeType).toBe(NEXUS_MCP_APP_MIME_TYPE);
      const htmlText =
        firstContent !== undefined && 'text' in firstContent ? firstContent.text : '';
      expect(htmlText).toContain('NEXUS Operations Panel');
      expect(htmlText).toContain('ui/initialize');

      const panelCall = await client.callTool({ name: 'nexus_ops_panel', arguments: {} });
      expect(panelCall.isError).toBeUndefined();
      const contentItems = Array.isArray(panelCall.content) ? panelCall.content : [];
      expect(contentItems[0]).toMatchObject({ type: 'text' });
      expect(panelCall.structuredContent).toMatchObject({
        view: 'overview',
        readOnly: false,
      });
    } finally {
      await client.close();
      await writableController.getMcpServer().close();
    }
  });
});
