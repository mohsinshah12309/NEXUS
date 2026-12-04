import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { load as parseYaml } from 'js-yaml';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '../..');
const WORKFLOWS_DIR = path.join(ROOT_DIR, '.github', 'workflows');

interface ParsedWorkflow {
  name?: string;
  on?: Record<string, unknown>;
  jobs?: Record<
    string,
    {
      name?: string;
      needs?: string | string[];
      steps?: Array<{ name?: string; run?: string; uses?: string }>;
    }
  >;
}

function loadWorkflow(fileName: string): { raw: string; doc: ParsedWorkflow } {
  const fullPath = path.join(WORKFLOWS_DIR, fileName);
  expect(existsSync(fullPath)).toBe(true);
  const raw = readFileSync(fullPath, 'utf8');
  const doc = parseYaml(raw) as ParsedWorkflow;
  expect(doc).toBeTruthy();
  return { raw, doc };
}

describe('Phase 61 GitHub Actions CI/CD Workflows', () => {
  it('defines all four required workflow files with valid YAML and jobs', () => {
    for (const file of ['ci.yml', 'cd.yml', 'evaluations.yml', 'security.yml']) {
      const { doc } = loadWorkflow(file);
      expect(typeof doc.name).toBe('string');
      expect(doc.jobs).toBeDefined();
      expect(Object.keys(doc.jobs ?? {}).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('enforces lint, type-check, unit, integration, and OpenAPI gates in ci.yml', () => {
    const { raw, doc } = loadWorkflow('ci.yml');
    expect(doc.jobs?.quality).toBeDefined();
    expect(doc.jobs?.['unit-tests']).toBeDefined();
    expect(doc.jobs?.['integration-tests']).toBeDefined();
    expect(raw).toContain('npm run lint');
    expect(raw).toContain('npm run type-check');
    expect(raw).toContain('npm run openapi:validate');
    expect(raw).toContain('npm run test:unit');
    expect(raw).toContain('npm run test:integration');
  });

  it('configures GHCR Docker push, Render/Vercel deploy, one-click rollback, and notifications in cd.yml', () => {
    const { raw, doc } = loadWorkflow('cd.yml');
    expect(doc.jobs?.['build-and-push-ghcr']).toBeDefined();
    expect(doc.jobs?.['deploy-render']).toBeDefined();
    expect(doc.jobs?.['deploy-vercel']).toBeDefined();
    expect(doc.jobs?.['notify-deployment']).toBeDefined();
    expect(raw).toContain('ghcr.io');
    expect(raw).toContain('rollback_commit_sha');
    expect(raw).toContain('SLACK_WEBHOOK_URL');
    expect(raw).toContain('issues.create');
  });

  it('configures npm audit, secret scan, and threat-model red-team gate in security.yml', () => {
    const { raw, doc } = loadWorkflow('security.yml');
    expect(doc.jobs?.['dependency-audit']).toBeDefined();
    expect(doc.jobs?.['secret-scan']).toBeDefined();
    expect(doc.jobs?.['threat-model-redteam']).toBeDefined();
    expect(raw).toContain('npm audit --audit-level=high');
    expect(raw).toContain('tests/security/threat-model-redteam.test.ts');
  });
});
