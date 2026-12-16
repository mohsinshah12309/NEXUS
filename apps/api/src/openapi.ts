/**
 * @nexus/api - OpenAPI 3.0 Document Builder, Enricher & Structural Validator
 * Phase 58: Generates OpenAPI spec with Bearer + API-Key security schemes,
 * request/response examples, schemas & deprecation notices.
 */

import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

export interface OpenApiValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly pathCount: number;
  readonly securitySchemes: readonly string[];
}

const REQUEST_RESPONSE_EXAMPLES: Readonly<
  Record<
    string,
    {
      readonly requestExample?: Record<string, unknown> | undefined;
      readonly responseExample?: Record<string, unknown> | undefined;
      readonly deprecated?: boolean | undefined;
      readonly deprecationNote?: string | undefined;
    }
  >
> = {
  'POST /api/v1/agents': {
    requestExample: {
      name: 'Incident Triager',
      description: 'Triages incoming infrastructure alerts and assigns severity',
      prompt: 'Analyze logs using read_logs and summarize root cause.',
      modelConfig: {
        provider: 'groq',
        model: 'llama3-8b-8192',
        temperature: 0.1,
        maxTokens: 512,
      },
      toolPermissions: ['read_logs', 'query_metrics'],
      budgetLimit: 25,
    },
    responseExample: {
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Incident Triager',
      status: 'draft',
      version: 1,
    },
  },
  'POST /api/v1/agents/{id}/promote': {
    deprecated: true,
    deprecationNote:
      'Deprecated: prefer /api/v1/agents/{id}/promote-to-staging or /promote-to-production.',
    requestExample: { targetStatus: 'staging' },
    responseExample: { id: '44444444-4444-4444-8444-444444444444', status: 'staging' },
  },
  'POST /api/v1/executions': {
    requestExample: {
      workflowVersionId: '55555555-5555-4555-8555-555555555555',
      input: { incidentId: 'inc-1042', service: 'checkout-api' },
    },
    responseExample: {
      id: '66666666-6666-4666-8666-666666666666',
      status: 'running',
    },
  },
  'POST /api/v1/incidents': {
    requestExample: {
      title: 'PostgreSQL connection pool exhausted',
      severity: 'high',
      description: 'API error rate spiked on checkout-service',
      source: 'webhook',
    },
    responseExample: {
      incident: { id: '77777777-7777-4777-8777-777777777777', status: 'investigating' },
    },
  },
};

export function buildNexusOpenApiDocument(app: INestApplication): OpenAPIObject {
  const swaggerConfig = new DocumentBuilder()
    .setTitle('NEXUS API')
    .setDescription(
      'Enterprise AI Agent Reliability & Operations Platform API (Bearer JWT + X-Nexus-Api-Key)'
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Organization-scoped JWT access token from POST /api/v1/auth/login',
      },
      'bearer'
    )
    .addApiKey(
      {
        type: 'apiKey',
        name: 'X-Nexus-Api-Key',
        in: 'header',
        description: 'Service or MCP machine API key',
      },
      'api-key'
    )
    .addServer('http://localhost:3000', 'Local Development API')
    .addServer('https://nexus-api.onrender.com', 'Production Render Deployment')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);

  const components = document.components ?? {};
  const existingSchemas = components.schemas ?? {};
  document.components = {
    ...components,
    schemas: {
      ...existingSchemas,
      ApiErrorResponse: {
        type: 'object',
        required: ['status', 'message'],
        properties: {
          status: { type: 'string', example: 'error' },
          message: { type: 'string', example: 'Validation failed' },
          code: { type: 'string', example: 'VALIDATION_ERROR' },
          details: { type: 'object' },
        },
      },
      HealthCheckResponse: {
        type: 'object',
        required: ['status', 'timestamp'],
        properties: {
          status: { type: 'string', example: 'ok' },
          timestamp: { type: 'string', format: 'date-time' },
        },
      },
    },
  };

  for (const [routePath, pathItem] of Object.entries(document.paths)) {
    const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;
    for (const method of methods) {
      const op = pathItem[method];
      if (op === undefined) continue;
      const key = `${method.toUpperCase()} ${routePath}`;
      const meta = REQUEST_RESPONSE_EXAMPLES[key];

      if (meta?.deprecated === true) {
        op.deprecated = true;
        if (meta.deprecationNote !== undefined) {
          op.description =
            op.description !== undefined
              ? `${op.description}\n\n${meta.deprecationNote}`
              : meta.deprecationNote;
        }
      }

      if (meta?.requestExample !== undefined) {
        op.requestBody = {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object' },
              example: meta.requestExample,
            },
          },
        };
      }

      if (op.responses['200'] !== undefined || op.responses['201'] !== undefined) {
        const okKey = op.responses['201'] !== undefined ? '201' : '200';
        const existingOk = op.responses[okKey];
        if (
          meta?.responseExample !== undefined &&
          typeof existingOk === 'object' &&
          existingOk !== null
        ) {
          op.responses[okKey] = {
            ...existingOk,
            content: {
              'application/json': {
                schema: { type: 'object' },
                example: meta.responseExample,
              },
            },
          };
        }
      }

      if (!routePath.startsWith('/health') && !routePath.startsWith('/api/v1/auth/')) {
        op.security ??= [{ bearer: [] }, { 'api-key': [] }];
      }
    }
  }

  return document;
}

export function validateOpenApiDocument(doc: unknown): OpenApiValidationResult {
  const errors: string[] = [];
  if (typeof doc !== 'object' || doc === null) {
    return {
      valid: false,
      errors: ['OpenAPI document must be a non-null object'],
      pathCount: 0,
      securitySchemes: [],
    };
  }

  const record = doc as {
    readonly openapi?: unknown;
    readonly info?: { readonly title?: unknown; readonly version?: unknown } | undefined;
    readonly paths?: Record<string, unknown> | undefined;
    readonly components?:
      { readonly securitySchemes?: Record<string, unknown> | undefined } | undefined;
  };

  if (typeof record.openapi !== 'string' || !record.openapi.startsWith('3.')) {
    errors.push('Missing or non-3.x "openapi" version field');
  }
  if (typeof record.info?.title !== 'string' || typeof record.info?.version !== 'string') {
    errors.push('Missing info.title or info.version');
  }

  const paths = record.paths ?? {};
  const pathKeys = Object.keys(paths);
  if (pathKeys.length === 0) {
    errors.push('OpenAPI document contains zero paths');
  }

  const securitySchemes = Object.keys(record.components?.securitySchemes ?? {});
  if (!securitySchemes.includes('bearer') || !securitySchemes.includes('api-key')) {
    errors.push('OpenAPI document must define both "bearer" and "api-key" security schemes');
  }

  return {
    valid: errors.length === 0,
    errors,
    pathCount: pathKeys.length,
    securitySchemes,
  };
}
