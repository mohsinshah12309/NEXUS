/**
 * @nexus/tool-registry - Tool Registry, JSON Schema Validation & Dry-Run Execution
 * Phase 15: Tool Registry Schema & API
 */

import {
  BUILTIN_TOOL_IDS,
  type JsonSchemaObject,
  type Tool,
  type ToolCall,
  type ToolId,
  type ToolResult,
  asAgentId,
  asToolId,
} from '@nexus/shared';

export type { Tool, ToolCall, ToolId, ToolResult };

export interface JsonSchemaValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

export interface ToolDryRunResult {
  readonly inputValid: boolean;
  readonly outputValid: boolean;
  readonly validationErrors: readonly string[];
  readonly output: unknown;
  readonly durationMs: number;
}

export interface RegisteredTool {
  readonly definition: Tool;
  execute(call: ToolCall): Promise<ToolResult>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const BLOCKED_METADATA_HOSTS = new Set<string>([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
]);

/**
 * Validate external HTTP/MCP tool endpoint URLs to prevent non-HTTP schemes and metadata SSRF.
 */
export function validateToolEndpointUrl(endpoint: string): {
  readonly valid: boolean;
  readonly reason?: string | undefined;
} {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return { valid: false, reason: 'Endpoint must be a valid URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      reason: `Unsupported endpoint protocol "${parsed.protocol}"; only http: and https: are allowed`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(host)) {
    return { valid: false, reason: `Endpoint host "${host}" is blocked by SSRF policy` };
  }

  return { valid: true };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateFormat(value: string, format: NonNullable<JsonSchemaObject['format']>): boolean {
  switch (format) {
    case 'uuid':
      return UUID_REGEX.test(value);
    case 'email':
      return EMAIL_REGEX.test(value);
    case 'date-time':
      return !Number.isNaN(Date.parse(value));
    case 'uri':
      try {
        new URL(value);
        return true;
      } catch {
        return false;
      }
  }
}

/**
 * Validate arbitrary runtime values against a JSON Schema definition.
 */
export function validateAgainstJsonSchema(
  schema: JsonSchemaObject,
  value: unknown,
  path = '$'
): JsonSchemaValidationResult {
  const errors: string[] = [];

  if (value === null) {
    if (schema.nullable === true || schema.type === 'null') {
      return { valid: true, errors };
    }
    return { valid: false, errors: [`${path}: expected ${schema.type}, got null`] };
  }

  if (value === undefined) {
    return { valid: false, errors: [`${path}: value is required (expected ${schema.type})`] };
  }

  switch (schema.type) {
    case 'string': {
      if (typeof value !== 'string') {
        errors.push(`${path}: expected string, got ${typeof value}`);
        break;
      }
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        errors.push(
          `${path}: string length ${value.length} is less than minLength ${schema.minLength}`
        );
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        errors.push(`${path}: string length ${value.length} exceeds maxLength ${schema.maxLength}`);
      }
      if (schema.enum !== undefined && !schema.enum.includes(value)) {
        errors.push(`${path}: must be one of [${schema.enum.join(', ')}]`);
      }
      if (schema.format !== undefined && !validateFormat(value, schema.format)) {
        errors.push(`${path}: invalid format "${schema.format}"`);
      }
      break;
    }

    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
        errors.push(`${path}: expected ${schema.type}, got ${typeof value}`);
        break;
      }
      if (schema.type === 'integer' && !Number.isInteger(value)) {
        errors.push(`${path}: expected integer`);
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        errors.push(`${path}: value ${value} is less than minimum ${schema.minimum}`);
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        errors.push(`${path}: value ${value} exceeds maximum ${schema.maximum}`);
      }
      break;
    }

    case 'boolean': {
      if (typeof value !== 'boolean') {
        errors.push(`${path}: expected boolean, got ${typeof value}`);
      }
      break;
    }

    case 'null': {
      errors.push(`${path}: expected null`);
      break;
    }

    case 'array': {
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected array`);
        break;
      }
      if (schema.items !== undefined) {
        const itemSchema = schema.items;
        for (let idx = 0; idx < value.length; idx += 1) {
          const itemCheck = validateAgainstJsonSchema(itemSchema, value[idx], `${path}[${idx}]`);
          errors.push(...itemCheck.errors);
        }
      }
      break;
    }

    case 'object': {
      if (!isPlainRecord(value)) {
        errors.push(`${path}: expected object`);
        break;
      }

      if (schema.required !== undefined) {
        for (const reqKey of schema.required) {
          if (!(reqKey in value) || value[reqKey] === undefined) {
            errors.push(`${path}.${reqKey}: required property missing`);
          }
        }
      }

      const props = schema.properties ?? {};
      for (const [key, propValue] of Object.entries(value)) {
        if (propValue === undefined) {
          continue;
        }
        const propSchema = props[key];
        if (propSchema !== undefined) {
          const nested = validateAgainstJsonSchema(propSchema, propValue, `${path}.${key}`);
          errors.push(...nested.errors);
        } else if (schema.additionalProperties === false) {
          errors.push(`${path}.${key}: unexpected additional property`);
        } else if (
          schema.additionalProperties !== undefined &&
          typeof schema.additionalProperties === 'object'
        ) {
          const nested = validateAgainstJsonSchema(
            schema.additionalProperties,
            propValue,
            `${path}.${key}`
          );
          errors.push(...nested.errors);
        }
      }
      break;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Synthesize deterministic JSON-Schema-compliant dry-run output when testing custom tools.
 */
export function synthesizeOutputFromJsonSchema(schema: JsonSchemaObject): unknown {
  if (schema.enum !== undefined && schema.enum.length > 0) {
    return schema.enum[0];
  }

  switch (schema.type) {
    case 'string': {
      if (schema.format === 'uuid') {
        return '00000000-0000-4000-8000-000000000000';
      }
      if (schema.format === 'email') {
        return 'dry-run@nexus.dev';
      }
      if (schema.format === 'date-time') {
        return '2026-12-04T00:00:00.000Z';
      }
      if (schema.format === 'uri') {
        return 'https://nexus.internal/dry-run';
      }
      return 'dry-run-ok';
    }
    case 'integer': {
      return Math.max(1, Math.ceil(schema.minimum ?? 1));
    }
    case 'number': {
      return Math.max(1, schema.minimum ?? 1);
    }
    case 'boolean': {
      return true;
    }
    case 'null': {
      return null;
    }
    case 'array': {
      return schema.items !== undefined ? [synthesizeOutputFromJsonSchema(schema.items)] : [];
    }
    case 'object': {
      const result: Record<string, unknown> = {};
      const props = schema.properties ?? {};
      const requiredKeys = new Set(schema.required ?? []);
      for (const [key, propSchema] of Object.entries(props)) {
        if (requiredKeys.has(key) || Object.keys(props).length <= 5) {
          result[key] = synthesizeOutputFromJsonSchema(propSchema);
        }
      }
      return result;
    }
  }
}

export const BUILTIN_TOOLS: readonly Tool[] = [
  {
    id: asToolId(BUILTIN_TOOL_IDS['read-logs']),
    name: 'read-logs',
    description: 'Query recent service logs filtered by service name, severity level, and limit.',
    category: 'database',
    provider: 'internal',
    riskLevel: 'low',
    isIrreversible: false,
    requiresDoubleApproval: false,
    inputSchema: {
      type: 'object',
      required: ['service'],
      additionalProperties: false,
      properties: {
        service: { type: 'string', minLength: 1 },
        level: { type: 'string', enum: ['debug', 'info', 'warn', 'error'] },
        limit: { type: 'integer', minimum: 1, maximum: 500 },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['service', 'entries', 'count'],
      additionalProperties: false,
      properties: {
        service: { type: 'string' },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            required: ['timestamp', 'level', 'message'],
            properties: {
              timestamp: { type: 'string', format: 'date-time' },
              level: { type: 'string' },
              message: { type: 'string' },
            },
          },
        },
        count: { type: 'integer', minimum: 0 },
      },
    },
    examples: [
      {
        description: 'Fetch latest error logs for checkout-service',
        input: { service: 'checkout-service', level: 'error', limit: 20 },
        output: {
          service: 'checkout-service',
          entries: [
            {
              timestamp: '2026-12-04T00:00:00.000Z',
              level: 'error',
              message: '[DRY-RUN] Connection pool exhausted on primary replica',
            },
          ],
          count: 1,
        },
      },
    ],
  },
  {
    id: asToolId(BUILTIN_TOOL_IDS['read-deployments']),
    name: 'read-deployments',
    description: 'Inspect recent deployments and active replica revisions for a service.',
    category: 'compute',
    provider: 'internal',
    riskLevel: 'low',
    isIrreversible: false,
    requiresDoubleApproval: false,
    inputSchema: {
      type: 'object',
      required: ['service'],
      additionalProperties: false,
      properties: {
        service: { type: 'string', minLength: 1 },
        environment: { type: 'string', enum: ['staging', 'production'] },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['service', 'activeRevision', 'deployments'],
      additionalProperties: false,
      properties: {
        service: { type: 'string' },
        activeRevision: { type: 'string' },
        deployments: {
          type: 'array',
          items: {
            type: 'object',
            required: ['revision', 'status', 'deployedAt'],
            properties: {
              revision: { type: 'string' },
              status: { type: 'string' },
              deployedAt: { type: 'string', format: 'date-time' },
            },
          },
        },
      },
    },
    examples: [
      {
        description: 'List production deployments for auth-api',
        input: { service: 'auth-api', environment: 'production' },
        output: {
          service: 'auth-api',
          activeRevision: 'rev-2026-1204-01',
          deployments: [
            {
              revision: 'rev-2026-1204-01',
              status: 'healthy',
              deployedAt: '2026-12-04T00:00:00.000Z',
            },
          ],
        },
      },
    ],
  },
  {
    id: asToolId(BUILTIN_TOOL_IDS['read-runbooks']),
    name: 'read-runbooks',
    description: 'Search operational runbooks by incident topic or affected service.',
    category: 'file',
    provider: 'internal',
    riskLevel: 'low',
    isIrreversible: false,
    requiresDoubleApproval: false,
    inputSchema: {
      type: 'object',
      required: ['query'],
      additionalProperties: false,
      properties: {
        query: { type: 'string', minLength: 2 },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['matches'],
      additionalProperties: false,
      properties: {
        matches: {
          type: 'array',
          items: {
            type: 'object',
            required: ['title', 'path', 'summary'],
            properties: {
              title: { type: 'string' },
              path: { type: 'string' },
              summary: { type: 'string' },
            },
          },
        },
      },
    },
    examples: [
      {
        description: 'Look up database saturation mitigation steps',
        input: { query: 'postgres connection saturation', limit: 3 },
        output: {
          matches: [
            {
              title: 'PostgreSQL Pool Saturation Playbook',
              path: 'runbooks/postgres-pool.md',
              summary: 'Inspect idle transactions and bounce leaked worker connections.',
            },
          ],
        },
      },
    ],
  },
  {
    id: asToolId(BUILTIN_TOOL_IDS['restart-service']),
    name: 'restart-service',
    description: 'Trigger a rolling restart of a service in the target environment.',
    category: 'compute',
    provider: 'internal',
    riskLevel: 'high',
    isIrreversible: false,
    requiresDoubleApproval: false,
    inputSchema: {
      type: 'object',
      required: ['service', 'environment', 'reason'],
      additionalProperties: false,
      properties: {
        service: { type: 'string', minLength: 1 },
        environment: { type: 'string', enum: ['staging', 'production'] },
        reason: { type: 'string', minLength: 5 },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['service', 'environment', 'restarted', 'status'],
      additionalProperties: false,
      properties: {
        service: { type: 'string' },
        environment: { type: 'string' },
        restarted: { type: 'boolean' },
        status: { type: 'string' },
      },
    },
    examples: [
      {
        description: 'Rolling restart of worker-api in staging',
        input: {
          service: 'worker-api',
          environment: 'staging',
          reason: 'Recover stuck consumer threads',
        },
        output: {
          service: 'worker-api',
          environment: 'staging',
          restarted: true,
          status: 'dry_run_scheduled',
        },
      },
    ],
  },
  {
    id: asToolId(BUILTIN_TOOL_IDS['rollback-deployment']),
    name: 'rollback-deployment',
    description: 'Roll back a service deployment to a known healthy target revision.',
    category: 'compute',
    provider: 'internal',
    riskLevel: 'high',
    isIrreversible: false,
    requiresDoubleApproval: false,
    inputSchema: {
      type: 'object',
      required: ['service', 'targetRevision', 'reason'],
      additionalProperties: false,
      properties: {
        service: { type: 'string', minLength: 1 },
        targetRevision: { type: 'string', minLength: 2 },
        reason: { type: 'string', minLength: 5 },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['service', 'rolledBackTo', 'status'],
      additionalProperties: false,
      properties: {
        service: { type: 'string' },
        rolledBackTo: { type: 'string' },
        status: { type: 'string' },
      },
    },
    examples: [
      {
        description: 'Roll back checkout-service after latency spike',
        input: {
          service: 'checkout-service',
          targetRevision: 'rev-2026-1203-14',
          reason: 'P95 latency exceeded 2s after latest rollout',
        },
        output: {
          service: 'checkout-service',
          rolledBackTo: 'rev-2026-1203-14',
          status: 'dry_run_rollback_ready',
        },
      },
    ],
  },
  {
    id: asToolId(BUILTIN_TOOL_IDS['send-notification']),
    name: 'send-notification',
    description: 'Dispatch an incident notification message to a channel or webhook target.',
    category: 'notification',
    provider: 'http',
    riskLevel: 'medium',
    isIrreversible: false,
    requiresDoubleApproval: false,
    endpoint: 'https://hooks.nexus.internal/notify',
    inputSchema: {
      type: 'object',
      required: ['channel', 'message'],
      additionalProperties: false,
      properties: {
        channel: { type: 'string', minLength: 1 },
        message: { type: 'string', minLength: 1, maxLength: 2000 },
        severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['channel', 'delivered', 'dryRun'],
      additionalProperties: false,
      properties: {
        channel: { type: 'string' },
        delivered: { type: 'boolean' },
        dryRun: { type: 'boolean' },
      },
    },
    examples: [
      {
        description: 'Notify on-call channel of mitigation',
        input: {
          channel: '#ops-incidents',
          message: 'Mitigation complete for checkout-service',
          severity: 'medium',
        },
        output: {
          channel: '#ops-incidents',
          delivered: true,
          dryRun: true,
        },
      },
    ],
  },
  {
    id: asToolId(BUILTIN_TOOL_IDS['scale-resource']),
    name: 'scale-resource',
    description: 'Scale replica count for a target compute service.',
    category: 'compute',
    provider: 'internal',
    riskLevel: 'medium',
    isIrreversible: false,
    requiresDoubleApproval: false,
    inputSchema: {
      type: 'object',
      required: ['service', 'replicas', 'reason'],
      additionalProperties: false,
      properties: {
        service: { type: 'string', minLength: 1 },
        replicas: { type: 'integer', minimum: 1, maximum: 100 },
        reason: { type: 'string', minLength: 5 },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['service', 'replicas', 'previousReplicas', 'status'],
      additionalProperties: false,
      properties: {
        service: { type: 'string' },
        replicas: { type: 'integer' },
        previousReplicas: { type: 'integer' },
        status: { type: 'string' },
      },
    },
    examples: [
      {
        description: 'Scale checkout-service from 3 to 6 replicas during traffic surge',
        input: {
          service: 'checkout-service',
          replicas: 6,
          reason: 'Mitigate CPU saturation on checkout pods',
        },
        output: {
          service: 'checkout-service',
          replicas: 6,
          previousReplicas: 3,
          status: 'dry_run_scaled',
        },
      },
    ],
  },
];

function createBuiltinRegisteredTool(definition: Tool): RegisteredTool {
  return {
    definition,
    execute: (call: ToolCall): Promise<ToolResult> => {
      const started = Date.now();
      const inputObj = isPlainRecord(call.input) ? call.input : {};
      let output: unknown;

      switch (definition.name) {
        case 'read-logs': {
          const service = typeof inputObj['service'] === 'string' ? inputObj['service'] : 'service';
          const level = typeof inputObj['level'] === 'string' ? inputObj['level'] : 'error';
          output = {
            service,
            entries: [
              {
                timestamp: call.requestedAt.toISOString(),
                level,
                message: `[DRY-RUN] Sample ${level} log entry for ${service}`,
              },
            ],
            count: 1,
          };
          break;
        }
        case 'read-deployments': {
          const service = typeof inputObj['service'] === 'string' ? inputObj['service'] : 'service';
          output = {
            service,
            activeRevision: 'rev-dry-run-01',
            deployments: [
              {
                revision: 'rev-dry-run-01',
                status: 'healthy',
                deployedAt: call.requestedAt.toISOString(),
              },
            ],
          };
          break;
        }
        case 'read-runbooks': {
          const query = typeof inputObj['query'] === 'string' ? inputObj['query'] : 'incident';
          output = {
            matches: [
              {
                title: `Runbook match for "${query}"`,
                path: 'runbooks/incident-triage.md',
                summary: `[DRY-RUN] Standard triage steps for ${query}.`,
              },
            ],
          };
          break;
        }
        case 'restart-service': {
          const service = typeof inputObj['service'] === 'string' ? inputObj['service'] : 'service';
          const environment =
            typeof inputObj['environment'] === 'string' ? inputObj['environment'] : 'staging';
          output = {
            service,
            environment,
            restarted: true,
            status: 'dry_run_scheduled',
          };
          break;
        }
        case 'rollback-deployment': {
          const service = typeof inputObj['service'] === 'string' ? inputObj['service'] : 'service';
          const targetRevision =
            typeof inputObj['targetRevision'] === 'string'
              ? inputObj['targetRevision']
              : 'rev-prev';
          output = {
            service,
            rolledBackTo: targetRevision,
            status: 'dry_run_rollback_ready',
          };
          break;
        }
        case 'send-notification': {
          const channel =
            typeof inputObj['channel'] === 'string' ? inputObj['channel'] : '#ops-alerts';
          output = {
            channel,
            delivered: true,
            dryRun: true,
          };
          break;
        }
        case 'scale-resource': {
          const service = typeof inputObj['service'] === 'string' ? inputObj['service'] : 'service';
          const replicas = typeof inputObj['replicas'] === 'number' ? inputObj['replicas'] : 2;
          output = {
            service,
            replicas,
            previousReplicas: Math.max(1, replicas - 1),
            status: 'dry_run_scaled',
          };
          break;
        }
        default: {
          output = synthesizeOutputFromJsonSchema(definition.outputSchema);
        }
      }

      return Promise.resolve({
        ok: true,
        callId: call.id,
        toolId: call.toolId,
        output,
        durationMs: Math.max(0, Date.now() - started),
      });
    },
  };
}

export class ToolRegistry {
  private readonly toolsById = new Map<string, RegisteredTool>();
  private readonly toolsByName = new Map<string, RegisteredTool>();

  register(tool: RegisteredTool): void {
    this.toolsById.set(tool.definition.id, tool);
    this.toolsByName.set(tool.definition.name, tool);
  }

  get(idOrName: ToolId | string): RegisteredTool | undefined {
    return this.toolsById.get(idOrName) ?? this.toolsByName.get(idOrName);
  }

  list(): readonly Tool[] {
    return Array.from(this.toolsById.values(), (entry) => entry.definition);
  }

  async dryRun(tool: Tool, input: unknown, simulatedOutput?: unknown): Promise<ToolDryRunResult> {
    const started = Date.now();
    const inputCheck = validateAgainstJsonSchema(tool.inputSchema, input, '$.input');
    if (!inputCheck.valid) {
      return {
        inputValid: false,
        outputValid: false,
        validationErrors: inputCheck.errors,
        output: null,
        durationMs: Math.max(0, Date.now() - started),
      };
    }

    let candidateOutput = simulatedOutput;
    if (candidateOutput === undefined) {
      const registered = this.get(tool.id) ?? this.get(tool.name);
      if (registered !== undefined) {
        const execResult = await registered.execute({
          id: `dry-run-${Date.now()}`,
          toolId: tool.id,
          agentId: asAgentId('dry-run'),
          idempotencyKey: `dry-run-${tool.id}`,
          input,
          requestedAt: new Date(),
        });
        if (!execResult.ok) {
          return {
            inputValid: true,
            outputValid: false,
            validationErrors: [execResult.error],
            output: null,
            durationMs: Math.max(execResult.durationMs, Date.now() - started),
          };
        }
        candidateOutput = execResult.output;
      } else {
        candidateOutput = synthesizeOutputFromJsonSchema(tool.outputSchema);
      }
    }

    const outputCheck = validateAgainstJsonSchema(tool.outputSchema, candidateOutput, '$.output');
    return {
      inputValid: true,
      outputValid: outputCheck.valid,
      validationErrors: outputCheck.errors,
      output: candidateOutput,
      durationMs: Math.max(0, Date.now() - started),
    };
  }
}

export function createDefaultToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  for (const tool of BUILTIN_TOOLS) {
    registry.register(createBuiltinRegisteredTool(tool));
  }
  return registry;
}
