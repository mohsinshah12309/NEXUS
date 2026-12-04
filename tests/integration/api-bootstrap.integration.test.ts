import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HealthResponse } from '@nexus/contracts';

import type * as AppFactoryModule from '../../apps/api/src/app';

describe('NEXUS API Phase 8 bootstrap integration', () => {
  let baseUrl = '';
  let closeApp: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    const appUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
    const { createApiApp } = (await import(appUrl)) as typeof AppFactoryModule;

    const app = await createApiApp({ CORS_ORIGINS: undefined }, { quiet: true });
    await app.listen(0, '127.0.0.1');
    const server = app.getHttpServer() as { address(): AddressInfo };
    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}`;
    closeApp = async (): Promise<void> => {
      await app.close();
    };
  });

  afterAll(async () => {
    if (closeApp !== undefined) {
      await closeApp();
    }
  });

  it('should serve GET /health with 200, HealthResponse payload, and X-Request-Id header', async () => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { 'x-request-id': 'phase8-req-001' },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('x-request-id')).toBe('phase8-req-001');

    const json: unknown = await res.json();
    expect(HealthResponse.safeParse(json).success).toBe(true);
  });

  it('should generate X-Request-Id when omitted and return structured 404 on unknown route', async () => {
    const res = await fetch(`${baseUrl}/api/v1/unknown-endpoint`);

    expect(res.status).toBe(404);
    const reqId = res.headers.get('x-request-id');
    expect(typeof reqId === 'string' && reqId.length > 0).toBe(true);

    const body = (await res.json()) as {
      status: string;
      code: string;
      requestId: string;
    };
    expect(body.status).toBe('error');
    expect(body.code).toBe('HTTP_404');
    expect(body.requestId).toBe(reqId);
  });

  it('should serve Swagger UI at /docs & /api/docs and OpenAPI JSON at /docs-json & /api/docs-json', async () => {
    const uiRes = await fetch(`${baseUrl}/docs/`);
    expect(uiRes.status).toBe(200);
    const html = await uiRes.text();
    expect(html.toLowerCase()).toContain('swagger');

    const apiUiRes = await fetch(`${baseUrl}/api/docs/`);
    expect(apiUiRes.status).toBe(200);

    const specRes = await fetch(`${baseUrl}/api/docs-json`);
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as {
      openapi?: string;
      info?: { title?: string };
      paths?: Record<string, unknown>;
      components?: { securitySchemes?: Record<string, unknown> };
    };
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info?.title).toBe('NEXUS API');
    expect(spec.paths?.['/health']).toBeDefined();
    expect(spec.components?.securitySchemes?.['bearer']).toBeDefined();
    expect(spec.components?.securitySchemes?.['api-key']).toBeDefined();
  });

  it('should allow configured CORS origins and withhold header from disallowed origins', async () => {
    const allowedRes = await fetch(`${baseUrl}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://nexus.vercel.app',
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe('https://nexus.vercel.app');

    const blockedRes = await fetch(`${baseUrl}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://malicious.example.invalid',
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(blockedRes.headers.get('access-control-allow-origin')).toBeNull();
  });
});
