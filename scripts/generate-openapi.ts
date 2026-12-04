/**
 * @nexus/api - Generate Machine-Readable openapi.yaml from Live NestJS Swagger Metadata
 * Phase 58: OpenAPI Spec Generation
 */

import 'reflect-metadata';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { config as loadEnv } from 'dotenv';
import yaml from 'js-yaml';

import type * as AppModuleTypes from '../apps/api/src/app';
import type * as OpenApiModuleTypes from '../apps/api/src/openapi';

async function generateOpenApi(): Promise<void> {
  const repoRoot = path.resolve(__dirname, '..');
  loadEnv({ path: path.join(repoRoot, '.env') });

  // Provide deterministic non-secret defaults if script runs offline in CI without .env
  process.env['JWT_SECRET'] ??= 'nexus-openapi-generator-placeholder-secret-32chars';
  process.env['DATABASE_URL'] ??= 'postgresql://nexus:nexus@localhost:5432/nexus_relational';
  process.env['MONGODB_URI'] ??= 'mongodb://localhost:27017/nexus';

  const { createApiApp } = (await import(
    pathToFileURL(path.join(repoRoot, 'apps', 'api', 'dist', 'app.js')).href
  )) as typeof AppModuleTypes;
  const { buildNexusOpenApiDocument, validateOpenApiDocument } = (await import(
    pathToFileURL(path.join(repoRoot, 'apps', 'api', 'dist', 'openapi.js')).href
  )) as typeof OpenApiModuleTypes;

  const app = await createApiApp({ CORS_ORIGINS: undefined }, { quiet: true });
  try {
    const document = buildNexusOpenApiDocument(app);
    const validation = validateOpenApiDocument(document);
    if (!validation.valid) {
      throw new Error(`Invalid generated OpenAPI document: ${validation.errors.join('; ')}`);
    }

    const yamlText = yaml.dump(document, { noRefs: true, lineWidth: 120 });
    const rootOut = path.join(repoRoot, 'openapi.yaml');
    const docsOut = path.join(repoRoot, 'docs', 'openapi', 'openapi.yaml');
    await fs.mkdir(path.dirname(docsOut), { recursive: true });
    await fs.writeFile(rootOut, yamlText, 'utf8');
    await fs.writeFile(docsOut, yamlText, 'utf8');

    // eslint-disable-next-line no-console
    console.log(
      `Generated openapi.yaml (${validation.pathCount} paths, schemes=${validation.securitySchemes.join(',')})`
    );
  } finally {
    await app.close();
  }
}

generateOpenApi().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Failed to generate openapi.yaml: ${message}\n`);
  process.exit(1);
});
