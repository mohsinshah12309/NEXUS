import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HealthResponse } from '@nexus/contracts';

import type * as AppFactoryModule from '../../apps/api/src/app';

describe('NEXUS API Release Smoke Suite', () => {
  let baseUrl = '';
  let closeApp: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    const appUrl = pathToFileURL(path.resolve(process.cwd(), 'apps/api/dist/app.js')).href;
    const { createApiApp } = (await import(appUrl)) as typeof AppFactoryModule;

    const app = await createApiApp({ CORS_ORIGINS: undefined }, { quiet: true });
    await app.listen(0, '127.0.0.1');
    const server = app.getHttpServer() as { address(): AddressInfo };
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    closeApp = async (): Promise<void> => {
      await app.close();
    };
  });

  afterAll(async () => {
    if (closeApp !== undefined) {
      await closeApp();
    }
  });

  it('SMOKE-01: GET /health responds HTTP 200 with valid HealthResponse payload', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(HealthResponse.safeParse(body).success).toBe(true);
  });

  it('SMOKE-02: GET /api/docs/ and GET /api/docs-json serve live Swagger & OpenAPI spec', async () => {
    const [uiRes, jsonRes] = await Promise.all([
      fetch(`${baseUrl}/api/docs/`),
      fetch(`${baseUrl}/api/docs-json`),
    ]);
    expect(uiRes.status).toBe(200);
    expect(jsonRes.status).toBe(200);
    const doc = (await jsonRes.json()) as { openapi?: string };
    expect(doc.openapi).toMatch(/^3\./);
  });

  it('SMOKE-03: protected routes fail closed with HTTP 401 when unauthenticated', async () => {
    const protectedEndpoints = ['/api/v1/agents', '/api/v1/incidents', '/api/v1/executions'];
    const responses = await Promise.all(
      protectedEndpoints.map((endpoint) => fetch(`${baseUrl}${endpoint}`))
    );
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });
});
