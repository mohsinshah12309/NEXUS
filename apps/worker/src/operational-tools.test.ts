import { createServer, type Server } from 'node:http';

import { afterEach, describe, expect, it } from 'vitest';

import { asAgentId, type ToolCall } from '@nexus/shared';

import { createOperationalToolRegistry } from './activities/operational-tools';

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
async function fixture(): Promise<{ endpoint: string; requests: string[] }> {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url ?? '');
    if (req.headers.authorization !== 'Bearer test-token') {
      res.writeHead(401);
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (req.url?.startsWith('/logs') === true)
      res.end(
        JSON.stringify({
          service: 'api',
          entries: [
            {
              timestamp: '2026-12-12T00:00:00Z',
              level: 'error',
              message: 'Observed connection timeout',
            },
          ],
          count: 1,
        })
      );
    else if (req.url === '/deployments')
      res.end(
        JSON.stringify({
          service: 'api',
          activeRevision: 'abc123',
          deployments: [
            { revision: 'abc123', status: 'active', deployedAt: '2026-12-12T00:00:00Z' },
          ],
        })
      );
    else if (req.url === '/wrong-service')
      res.end(JSON.stringify({ service: 'private', entries: [], count: 0 }));
    else if (req.url === '/oversized') res.end(JSON.stringify({ padding: 'x'.repeat(1_000_001) }));
    else if (req.url === '/redirect') {
      res.writeHead(307, { Location: '/logs' });
      res.end();
    } else res.end('{}');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Missing port');
  return { endpoint: `http://127.0.0.1:${address.port}`, requests };
}
function config(endpoint: string, route = '/logs', token = 'test-token'): Record<string, string> {
  return {
    SOURCE_TOKEN: token,
    DIAGNOSTIC_SOURCES_JSON: JSON.stringify([
      {
        organizationId: 'org',
        service: 'api',
        toolName: 'read-logs',
        sourceId: 'application-logs',
        endpoint: endpoint + route,
        tokenEnv: 'SOURCE_TOKEN',
      },
      {
        organizationId: 'org',
        service: 'api',
        toolName: 'read-deployments',
        sourceId: 'release-history',
        endpoint: endpoint + '/deployments',
        tokenEnv: 'SOURCE_TOKEN',
      },
    ]),
  };
}
function invoke(
  registry: ReturnType<typeof createOperationalToolRegistry>,
  name = 'read-logs',
  input: unknown = { service: 'api' }
): ReturnType<NonNullable<ReturnType<typeof registry.get>>['execute']> {
  const tool = registry.get(name);
  if (tool === undefined) throw new Error('Missing fixture tool');
  const call: ToolCall = {
    id: 'call',
    agentId: asAgentId('agent'),
    toolId: tool.definition.id,
    input,
    idempotencyKey: 'key',
    requestedAt: new Date(),
  };
  return tool.execute(call);
}
describe('operational read-only evidence', () => {
  it('reads two authenticated sources and records provenance without fabricated values', async () => {
    const source = await fixture();
    const registry = createOperationalToolRegistry(config(source.endpoint), () => 'org', {
      allowLocalHttp: true,
    });
    expect(await invoke(registry)).toMatchObject({
      ok: true,
      output: {
        count: 1,
        source: { id: 'application-logs', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
      },
    });
    expect(await invoke(registry, 'read-deployments')).toMatchObject({
      ok: true,
      output: { activeRevision: 'abc123', source: { id: 'release-history' } },
    });
    expect(source.requests).toEqual(['/logs', '/deployments']);
  });
  it('does not contact another tenant or resource source', async () => {
    const source = await fixture();
    const registry = createOperationalToolRegistry(config(source.endpoint), () => 'other', {
      allowLocalHttp: true,
    });
    expect(await invoke(registry)).toMatchObject({ ok: false, code: 'TOOL_NOT_CONFIGURED' });
    const own = createOperationalToolRegistry(config(source.endpoint), () => 'org', {
      allowLocalHttp: true,
    });
    expect(await invoke(own, 'read-logs', { service: 'other' })).toMatchObject({
      ok: false,
      code: 'TOOL_NOT_CONFIGURED',
    });
    expect(source.requests).toEqual([]);
  });
  it.each(['/wrong-service', '/oversized', '/redirect', '/invalid'])(
    'rejects invalid source %s',
    async (route) => {
      const source = await fixture();
      const registry = createOperationalToolRegistry(config(source.endpoint, route), () => 'org', {
        allowLocalHttp: true,
      });
      expect((await invoke(registry)).ok).toBe(false);
    }
  );
  it('rejects credentials, missing adapters, and URLs in tool arguments', async () => {
    const source = await fixture();
    const registry = createOperationalToolRegistry(
      config(source.endpoint, '/logs', 'wrong'),
      () => 'org',
      { allowLocalHttp: true }
    );
    expect(await invoke(registry)).toMatchObject({ ok: false, code: 'TOOL_SOURCE_UNAVAILABLE' });
    expect(
      await invoke(registry, 'restart-service', {
        service: 'api',
        environment: 'production',
        reason: 'test reason',
      })
    ).toMatchObject({ ok: false, code: 'TOOL_NOT_CONFIGURED' });
    expect(
      await invoke(registry, 'read-logs', { service: 'api', endpoint: 'https://other.test' })
    ).toMatchObject({ ok: false, code: 'TOOL_INPUT_INVALID' });
  });
  it('requires HTTPS and denies duplicate mappings', () => {
    expect(() => createOperationalToolRegistry(config('http://127.0.0.1'), () => 'org')).toThrow(
      'HTTPS'
    );
    const env = config('https://evidence.example.test');
    const mappings: unknown[] = JSON.parse(env['DIAGNOSTIC_SOURCES_JSON'] ?? '[]');
    env['DIAGNOSTIC_SOURCES_JSON'] = JSON.stringify([...mappings, mappings[0]]);
    expect(() => createOperationalToolRegistry(env, () => 'org')).toThrow('Duplicate');
  });
});
