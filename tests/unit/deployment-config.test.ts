import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { load as parseYaml } from 'js-yaml';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '../..');

interface RenderService {
  type: string;
  name: string;
  runtime: string;
  dockerfilePath: string;
  healthCheckPath?: string;
  envVars?: Array<{ key: string; value?: string; sync?: boolean }>;
}

interface RenderBlueprint {
  services?: RenderService[];
}

describe('Phase 62 Deployment Configuration & Dockerfiles', () => {
  it('defines hardened non-root multi-stage Dockerfiles for API and Worker', () => {
    const apiDockerfile = readFileSync(path.join(ROOT_DIR, 'apps/api/Dockerfile'), 'utf8');
    const workerDockerfile = readFileSync(path.join(ROOT_DIR, 'apps/worker/Dockerfile'), 'utf8');

    expect(apiDockerfile).toContain('FROM node:20-alpine');
    expect(apiDockerfile).toContain('USER node');
    expect(apiDockerfile).toContain('HEALTHCHECK');
    expect(apiDockerfile).toContain('/health');
    expect(apiDockerfile).toContain('apps/api/dist/main.js');

    expect(workerDockerfile).toContain('FROM node:20-alpine');
    expect(workerDockerfile).toContain('USER node');
    expect(workerDockerfile).toContain('apps/worker/dist/main.js');

    const dockerignore = readFileSync(path.join(ROOT_DIR, '.dockerignore'), 'utf8');
    expect(dockerignore).toContain('.env');
    expect(dockerignore).toContain('node_modules');
  });

  it('defines valid render.yaml blueprint with /health monitoring and secret sync flags', () => {
    const raw = readFileSync(path.join(ROOT_DIR, 'render.yaml'), 'utf8');
    const blueprint = parseYaml(raw) as RenderBlueprint;

    expect(blueprint.services).toBeDefined();
    const api = blueprint.services?.find((s) => s.name === 'nexus-api');
    const worker = blueprint.services?.find((s) => s.name === 'nexus-worker');

    expect(api).toBeDefined();
    expect(api?.type).toBe('web');
    expect(api?.healthCheckPath).toBe('/api/v1/health/ready');
    expect(api?.dockerfilePath).toBe('./apps/api/Dockerfile');
    expect(api?.envVars?.find((e) => e.key === 'DATABASE_URL')?.sync).toBe(false);
    expect(api?.envVars?.find((e) => e.key === 'JWT_SECRET')?.sync).toBe(false);
    expect(api?.envVars?.find((e) => e.key === 'CORS_ORIGINS')?.sync).toBe(false);
    expect(api?.envVars?.find((e) => e.key === 'PG_SSL_CA_PEM')?.sync).toBe(false);
    expect(worker).toBeUndefined();
    expect(blueprint.services).toHaveLength(1);
    expect(api).toMatchObject({ plan: 'free', autoDeploy: false });
  });

  it('defines valid vercel.json with Next.js build settings and security headers', () => {
    const raw = readFileSync(path.join(ROOT_DIR, 'vercel.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      framework?: string;
      outputDirectory?: string;
      headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };

    expect(parsed.framework).toBe('nextjs');
    expect(parsed.outputDirectory).toBe('apps/web/.next');
    const rootHeaders = parsed.headers?.find((h) => h.source === '/(.*)')?.headers ?? [];
    const headerKeys = rootHeaders.map((h) => h.key);
    expect(headerKeys).toContain('X-Content-Type-Options');
    expect(headerKeys).toContain('X-Frame-Options');
    expect(headerKeys).toContain('Strict-Transport-Security');
  });

  it('documents Render, Vercel, Supabase, Atlas, Temporal, SSL, and rollback in deployment.md', () => {
    const docPath = path.join(ROOT_DIR, 'docs/operations/deployment.md');
    expect(existsSync(docPath)).toBe(true);
    const content = readFileSync(docPath, 'utf8');
    expect(content).toContain('nexus-api.onrender.com');
    expect(content).toContain('nexus.vercel.app');
    expect(content).toContain('Supabase');
    expect(content).toContain('MongoDB Atlas');
    expect(content).toContain('Temporal');
    expect(content).toContain('/health');
    expect(content).toContain('rollback_commit_sha');
  });
});
