/**
 * @nexus/api - CI OpenAPI Spec Validator Script
 * Phase 58: Verifies root openapi.yaml exists, parses cleanly, and satisfies schema + auth checks
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import yaml from 'js-yaml';

import { validateOpenApiDocument } from '../apps/api/src/openapi';

async function main(): Promise<void> {
  const specPath = path.resolve(__dirname, '..', 'openapi.yaml');
  const raw = await fs.readFile(specPath, 'utf8');
  const parsed = yaml.load(raw);
  const result = validateOpenApiDocument(parsed);
  if (!result.valid) {
    throw new Error(`openapi.yaml validation failed: ${result.errors.join('; ')}`);
  }
  // eslint-disable-next-line no-console
  console.log(
    `openapi.yaml validated: ${result.pathCount} endpoints, schemes=[${result.securitySchemes.join(', ')}]`
  );
}

main().catch((err: unknown) => {
  process.stderr.write(
    `OpenAPI validator error: ${err instanceof Error ? err.message : String(err)}\n`
  );
  process.exit(1);
});
