import { createServer, type Server } from 'node:http';

// eslint-disable-next-line import/no-unresolved -- SDK export map is verified by TypeScript and transport integration tests.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
// eslint-disable-next-line import/no-unresolved -- SDK export map is verified by TypeScript and transport integration tests.
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { asAgentId, type ToolCall } from '@nexus/shared';
import { createDefaultToolRegistry } from '@nexus/tool-registry';

import { configureMcpTools, createMcpTool, type McpConnection } from './activities/mcp-tools';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        })
    )
  );
});
async function fixture(
  mode: 'good' | 'bad-output' | 'slow' | 'redirect' | 'error' = 'good'
): Promise<{ endpoint: string; calls: string[] }> {
  const calls: string[] = [];
  const server = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer fixture-secret') {
      res.writeHead(401);
      res.end('secret must never be exposed');
      return;
    }
    if (mode === 'redirect') {
      res.writeHead(307, { Location: '/elsewhere' });
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      res.end();
      return;
    }
    const mcp = new McpServer({ name: 'fixture', version: '1' });
    mcp.registerTool('logs', { inputSchema: { service: z.string() } }, async ({ service }) => {
      calls.push(service);
      if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 400));
      if (mode === 'error')
        return { isError: true, content: [{ type: 'text', text: 'fixture-secret' }] };
      return {
        content: [],
        structuredContent: mode === 'bad-output' ? { service } : { service, entries: [], count: 0 },
      };
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void mcp.close();
    });
    void mcp
      .connect(transport)
      .then(() => transport.handleRequest(req, res))
      .catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No fixture port');
  return { endpoint: `http://127.0.0.1:${address.port}/mcp`, calls };
}
const fixtureTool = createDefaultToolRegistry().get('read-logs');
if (fixtureTool === undefined) throw new Error('Missing fixture tool');
const definition = fixtureTool.definition;
const call: ToolCall = {
  id: 'call',
  agentId: asAgentId('agent'),
  toolId: definition.id,
  input: { service: 'api' },
  idempotencyKey: 'stable',
  requestedAt: new Date(),
};
function connection(endpoint: string): McpConnection {
  return {
    organizationId: 'org',
    toolName: 'read-logs',
    remoteName: 'logs',
    endpoint,
    tokenEnv: 'MCP_TOKEN',
    timeoutMs: 2000,
  };
}
describe('authenticated MCP transport', () => {
  it('initializes, discovers tools and validates structured evidence over HTTP', async () => {
    const source = await fixture();
    const tool = createMcpTool(
      definition,
      () => ({ connection: connection(source.endpoint), token: 'fixture-secret' }),
      { allowLocalHttp: true }
    );
    expect(await tool.execute(call)).toMatchObject({
      ok: true,
      output: { service: 'api', entries: [], count: 0 },
    });
    expect(source.calls).toEqual(['api']);
  });
  it('rejects unauthorized connections without exposing remote errors', async () => {
    const source = await fixture();
    const result = await createMcpTool(
      definition,
      () => ({ connection: connection(source.endpoint), token: 'wrong-secret' }),
      { allowLocalHttp: true }
    ).execute(call);
    expect(result).toMatchObject({ ok: false, code: 'MCP_TRANSPORT_FAILURE', retryable: false });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(source.calls).toEqual([]);
  });
  it.each(['bad-output', 'error', 'redirect'] as const)('fails closed on %s', async (mode) => {
    const source = await fixture(mode);
    const result = await createMcpTool(
      definition,
      () => ({ connection: connection(source.endpoint), token: 'fixture-secret' }),
      { allowLocalHttp: true }
    ).execute(call);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('fixture-secret');
  });
  it('bounds the complete operation by a deadline', async () => {
    const source = await fixture('slow');
    const started = Date.now();
    const result = await createMcpTool(
      definition,
      () => ({
        connection: { ...connection(source.endpoint), timeoutMs: 100 },
        token: 'fixture-secret',
      }),
      { allowLocalHttp: true }
    ).execute(call);
    expect(result.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(1500);
  });
  it('does not call missing remote tools or send invalid inputs', async () => {
    const source = await fixture();
    const tool = createMcpTool(
      definition,
      () => ({
        connection: { ...connection(source.endpoint), remoteName: 'missing' },
        token: 'fixture-secret',
      }),
      { allowLocalHttp: true }
    );
    expect(await tool.execute(call)).toMatchObject({ ok: false, code: 'MCP_CAPABILITY_MISMATCH' });
    expect(await tool.execute({ ...call, input: { service: 1 } })).toMatchObject({
      ok: false,
      code: 'MCP_INPUT_INVALID',
    });
    expect(source.calls).toEqual([]);
  });
  it('requires HTTPS outside explicit loopback test fixtures', async () => {
    const tool = createMcpTool(definition, () => ({
      connection: connection('http://127.0.0.1/mcp'),
      token: 'fixture-secret',
    }));
    expect(await tool.execute(call)).toMatchObject({ ok: false, code: 'MCP_CONFIGURATION' });
  });
  it('never borrows another tenant credential or accepts duplicate mappings', async () => {
    const mapping = connection('https://mcp.example.test/mcp');
    const env = {
      MCP_TOOL_CONNECTIONS_JSON: JSON.stringify([mapping]),
      MCP_TOKEN: 'fixture-secret',
    };
    const registry = configureMcpTools(createDefaultToolRegistry(), env, () => 'other-tenant');
    expect(await registry.get('read-logs')?.execute(call)).toMatchObject({
      ok: false,
      code: 'MCP_CONFIGURATION',
    });
    expect(() =>
      configureMcpTools(
        createDefaultToolRegistry(),
        { MCP_TOOL_CONNECTIONS_JSON: JSON.stringify([mapping, mapping]) },
        () => 'org'
      )
    ).toThrow('Invalid MCP tool mapping');
  });
});
