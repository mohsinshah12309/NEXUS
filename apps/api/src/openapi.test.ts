import fs from 'node:fs/promises';
import path from 'node:path';

import { load as loadYaml } from 'js-yaml';
import { describe, expect, it } from 'vitest';

import { validateOpenApiDocument } from './openapi';

describe('Phase 58 OpenAPI Spec Validation tests', () => {
  it('validates generated openapi.yaml contains Bearer + API Key auth, endpoints, examples & deprecations', async () => {
    const specPath = path.resolve(__dirname, '..', '..', '..', 'openapi.yaml');
    const raw = await fs.readFile(specPath, 'utf8');
    const parsed = loadYaml(raw) as {
      readonly openapi?: string;
      readonly paths?: Record<string, Record<string, { readonly deprecated?: boolean }>>;
      readonly components?: { readonly schemas?: Record<string, unknown> };
    };

    const result = validateOpenApiDocument(parsed);
    expect(result.valid).toBe(true);
    expect(result.pathCount).toBeGreaterThanOrEqual(20);
    expect(result.securitySchemes).toContain('bearer');
    expect(result.securitySchemes).toContain('api-key');
    expect(parsed.paths?.['/api/v1/agents/{id}/promote']?.['post']?.deprecated).toBe(true);
    expect(parsed.components?.schemas?.['ApiErrorResponse']).toBeDefined();
  });
});
