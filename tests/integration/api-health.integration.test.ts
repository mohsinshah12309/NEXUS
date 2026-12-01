import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HealthResponse, type HealthResponseDTO } from '@nexus/contracts';

import type * as AppFactoryModule from '../../apps/api/src/app';

loadEnv({ path: path.resolve(process.cwd(), '.env') });

describe('NEXUS API Phase 9 live /health integration', () => {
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

  it('should return detailed dependency statuses for mongodb, postgres, temporal, and llm on GET /health', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);

    const json = (await res.json()) as HealthResponseDTO;
    expect(HealthResponse.safeParse(json).success).toBe(true);
    expect(json.dependencies).toBeDefined();

    const deps = json.dependencies;
    expect(deps?.['mongodb']).toBeDefined();
    expect(deps?.['postgres']).toBeDefined();
    expect(deps?.['temporal']).toBeDefined();
    expect(deps?.['llm']).toBeDefined();

    if (typeof process.env['MONGODB_URI'] === 'string' && process.env['MONGODB_URI'].length > 0) {
      expect(deps?.['mongodb']?.status).toBe('up');
    }
    if (typeof process.env['DATABASE_URL'] === 'string' && process.env['DATABASE_URL'].length > 0) {
      expect(deps?.['postgres']?.status).toBe('up');
    }
  });
});
