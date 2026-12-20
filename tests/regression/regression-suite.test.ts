import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { load as parseYaml } from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { parseStructuredJson } from '@nexus/agent-runtime';
import { createNexusCliProgram } from '@nexus/cli';

import { AppModule } from '../../apps/api/src/app.module';
import { FailureLabModule } from '../../apps/api/src/modules/failure-lab/failure-lab.module';
import { validateOpenApiDocument } from '../../apps/api/src/openapi';

const ROOT_DIR = path.resolve(__dirname, '../..');

describe('Regression Suite — Resolved Platform Defects', () => {
  it('REG-01: root tsconfig.json omits deprecated baseUrl and prefixes paths with ./', () => {
    const raw = readFileSync(path.join(ROOT_DIR, 'tsconfig.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
    };
    expect(parsed.compilerOptions?.baseUrl).toBeUndefined();
    const pathValues = Object.values(parsed.compilerOptions?.paths ?? {}).flat();
    expect(pathValues.length).toBeGreaterThanOrEqual(10);
    for (const entry of pathValues) {
      expect(entry.startsWith('./')).toBe(true);
    }
  });

  it('REG-02: FailureLabModule remains wired into Nest AppModule imports', () => {
    const importsMeta = Reflect.getMetadata('imports', AppModule) as unknown[] | undefined;
    expect(Array.isArray(importsMeta)).toBe(true);
    expect(importsMeta).toContain(FailureLabModule);
  });

  it('REG-03: CLI binds --cli-version instead of overriding agents promote --version option', () => {
    const program = createNexusCliProgram();
    const agentsCmd = program.commands.find((c) => c.name() === 'agents');
    const promoteCmd = agentsCmd?.commands.find((c) => c.name() === 'promote');
    expect(promoteCmd).toBeDefined();
    const versionOpt = promoteCmd?.options.find((opt) => opt.long === '--version');
    expect(versionOpt).toBeDefined();
    const rootVersionOpt = program.options.find((opt) => opt.long === '--cli-version');
    expect(rootVersionOpt).toBeDefined();
  });

  it('REG-04: OpenAPI openapi.yaml passes validateOpenApiDocument (schemas, security, deprecation)', () => {
    const raw = readFileSync(path.join(ROOT_DIR, 'openapi.yaml'), 'utf8');
    const parsed = parseYaml(raw) as Record<string, unknown>;
    const validation = validateOpenApiDocument(parsed);
    expect(validation.valid).toBe(true);
    expect(validation.pathCount).toBeGreaterThanOrEqual(90);
    expect(validation.securitySchemes).toContain('bearer');
    expect(validation.securitySchemes).toContain('api-key');
  });

  it('REG-05: n8n workflow JSONs under docs/n8n/workflows contain tags array for n8n SQLite import', () => {
    const workflowsDir = path.join(ROOT_DIR, 'docs/n8n/workflows');
    expect(existsSync(workflowsDir)).toBe(true);
    const files = readdirSync(workflowsDir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(3);

    for (const file of files) {
      const json = JSON.parse(readFileSync(path.join(workflowsDir, file), 'utf8')) as {
        tags?: unknown;
        nodes?: unknown[];
      };
      expect(Array.isArray(json.tags)).toBe(true);
      expect((json.nodes ?? []).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('REG-06: parseStructuredJson rejects a non-JSON response', async () => {
    const schema = z.object({ action: z.string() });
    await expect(
      parseStructuredJson('plain text without a JSON object', schema, 'Regression fixture')
    ).rejects.toThrow(/returned non-JSON output/);
  });
});
