import fs from 'node:fs';
import path from 'node:path';

import { load as loadYaml } from 'js-yaml';
import { describe, expect, it } from 'vitest';

interface ComposeService {
  readonly image?: string;
  readonly ports?: readonly string[];
  readonly healthcheck?: {
    readonly test?: unknown;
  };
  readonly depends_on?: Record<string, { readonly condition?: string }>;
  readonly profiles?: readonly string[];
}

interface ComposeFile {
  readonly services: Record<string, ComposeService>;
  readonly volumes?: Record<string, unknown>;
  readonly networks?: Record<string, unknown>;
}

const rootDir = path.resolve(import.meta.dirname, '../..');

describe('Phase 5 Docker Compose & local infrastructure config', () => {
  it('should define all 6 services with healthchecks and expected ports in docker-compose.yml', () => {
    const raw = fs.readFileSync(path.join(rootDir, 'docker-compose.yml'), 'utf-8');
    const parsed = loadYaml(raw) as ComposeFile;

    const expectedServices: Record<string, string> = {
      postgres: '5432',
      temporal: '7233',
      'temporal-ui': '8080',
      redis: '6379',
      mongodb: '27017',
      ollama: '11434',
    };

    for (const [serviceName, expectedPort] of Object.entries(expectedServices)) {
      const svc = parsed.services[serviceName];
      expect(svc).toBeDefined();
      expect(svc?.healthcheck?.test).toBeDefined();
      expect(svc?.ports?.some((p) => p.endsWith(`:${expectedPort}`))).toBe(true);
    }

    expect(parsed.services['temporal']?.depends_on?.['postgres']?.condition).toBe(
      'service_healthy'
    );
    expect(parsed.services['temporal-ui']?.depends_on?.['temporal']?.condition).toBe(
      'service_healthy'
    );
    expect(parsed.services['ollama']?.profiles).toContain('llm');
  });

  it('should parse docker-compose.override.yml cleanly and target valid services', () => {
    const mainRaw = fs.readFileSync(path.join(rootDir, 'docker-compose.yml'), 'utf-8');
    const overrideRaw = fs.readFileSync(path.join(rootDir, 'docker-compose.override.yml'), 'utf-8');
    const mainParsed = loadYaml(mainRaw) as ComposeFile;
    const overrideParsed = loadYaml(overrideRaw) as ComposeFile;

    for (const svcName of Object.keys(overrideParsed.services)) {
      expect(mainParsed.services[svcName]).toBeDefined();
    }
  });

  it('should provision nexus_temporal and pgvector in init-databases.sql', () => {
    const sql = fs.readFileSync(
      path.join(rootDir, 'infrastructure/docker/postgres/init-databases.sql'),
      'utf-8'
    );

    expect(sql).toContain('nexus_temporal');
    expect(sql).toContain('nexus_relational');
    expect(sql).toContain('CREATE EXTENSION IF NOT EXISTS vector');
  });

  it('should include all local connection strings in .env.local.example and startup script', () => {
    const envLocalExample = fs.readFileSync(path.join(rootDir, '.env.local.example'), 'utf-8');
    expect(envLocalExample).toContain('MONGODB_URI=mongodb://localhost:27017/nexus');
    expect(envLocalExample).toContain(
      'DATABASE_URL=postgresql://postgres:postgres@localhost:5432/nexus_relational'
    );
    expect(envLocalExample).toContain(
      'TEMPORAL_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/nexus_temporal'
    );
    expect(envLocalExample).toContain('REDIS_URL=redis://localhost:6379');
    expect(envLocalExample).toContain('TEMPORAL_ADDRESS=localhost:7233');
    expect(envLocalExample).toContain('OLLAMA_BASE_URL=http://localhost:11434');

    const startScript = fs.readFileSync(path.join(rootDir, 'scripts/start-local.sh'), 'utf-8');
    expect(startScript).toContain('docker compose');
    expect(startScript).toContain('.env.local.example');
  });

  it('should define otel-collector and signoz services under observability profile with config', () => {
    const raw = fs.readFileSync(path.join(rootDir, 'docker-compose.yml'), 'utf-8');
    const parsed = loadYaml(raw) as ComposeFile;

    const collector = parsed.services['otel-collector'];
    expect(collector).toBeDefined();
    expect(collector?.profiles).toContain('observability');
    expect(collector?.ports?.some((p) => p.endsWith(':4317'))).toBe(true);
    expect(collector?.ports?.some((p) => p.endsWith(':4318'))).toBe(true);
    expect(collector?.healthcheck?.test).toBeDefined();

    const signoz = parsed.services['signoz'];
    expect(signoz).toBeDefined();
    expect(signoz?.profiles).toContain('observability');
    expect(signoz?.ports?.some((p) => p.endsWith(':3301'))).toBe(true);
    expect(signoz?.depends_on?.['otel-collector']?.condition).toBe('service_healthy');

    const collectorConfig = fs.readFileSync(
      path.join(rootDir, 'infrastructure/docker/otel/otel-collector-config.yaml'),
      'utf-8'
    );
    expect(collectorConfig).toContain('otlp:');
    expect(collectorConfig).toContain('0.0.0.0:4318');
    expect(collectorConfig).toContain('health_check:');
  });
});
