/**
 * @nexus/mcp-server - NEXUS Model Context Protocol Server
 * Phase 55: Read-only MCP tool server with API-key auth, audit logging & @modelcontextprotocol/sdk
 */

import crypto from 'node:crypto';

// eslint-disable-next-line import/no-unresolved -- NodeNext ESM subpath export in @modelcontextprotocol/sdk
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
// eslint-disable-next-line import/no-unresolved -- NodeNext ESM subpath export in @modelcontextprotocol/sdk
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export interface McpAuditEntry {
  readonly timestamp: string;
  readonly toolName: string;
  readonly outcome: 'allowed' | 'denied' | 'error';
  readonly keyFingerprint: string | null;
  readonly readOnlyEnforced: boolean;
  readonly durationMs: number;
  readonly reason?: string | undefined;
}

export interface NexusMcpDataProvider {
  listExecutions(params: {
    readonly status?: string | undefined;
    readonly limit: number;
  }): Promise<unknown>;
  inspectExecution(executionId: string): Promise<unknown>;
  listAgents(params: {
    readonly status?: string | undefined;
    readonly limit: number;
  }): Promise<unknown>;
  listPendingApprovals(limit: number): Promise<unknown>;
}

export interface NexusMcpServerConfig {
  readonly apiBaseUrl: string;
  readonly expectedApiKey: string;
  readonly readOnly?: boolean | undefined;
  readonly dataProvider?: NexusMcpDataProvider | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly onAuditLog?: ((entry: McpAuditEntry) => void) | undefined;
}

export const NEXUS_MCP_READONLY_TOOLS = [
  'nexus_executions_list',
  'nexus_executions_inspect',
  'nexus_agents_list',
  'nexus_approvals_pending',
] as const;

function hashApiKeyFingerprint(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex').slice(0, 12);
}

export function extractMcpApiKey(
  headers: Readonly<Record<string, string | undefined>> | undefined,
  fallbackEnvKey?: string | undefined
): string | null {
  if (headers !== undefined) {
    const direct = headers['x-nexus-api-key'] ?? headers['X-Nexus-Api-Key'];
    if (typeof direct === 'string' && direct.trim().length > 0) {
      return direct.trim();
    }
    const auth = headers['authorization'] ?? headers['Authorization'];
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      const token = auth.slice(7).trim();
      if (token.length > 0) return token;
    }
  }
  if (typeof fallbackEnvKey === 'string' && fallbackEnvKey.trim().length > 0) {
    return fallbackEnvKey.trim();
  }
  return null;
}

export function verifyMcpApiKey(params: {
  readonly providedKey: string | null;
  readonly expectedApiKey: string;
}): boolean {
  if (params.providedKey === null || params.expectedApiKey.trim().length === 0) {
    return false;
  }
  const a = Buffer.from(params.providedKey);
  const b = Buffer.from(params.expectedApiKey);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createHttpMcpDataProvider(params: {
  readonly apiBaseUrl: string;
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch | undefined;
}): NexusMcpDataProvider {
  const baseUrl = params.apiBaseUrl.replace(/\/+$/, '');
  const fetchFn = params.fetchImpl ?? fetch;

  async function fetchJson(path: string): Promise<unknown> {
    const response = await fetchFn(`${baseUrl}${path}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Nexus-Api-Key': params.apiKey,
        Authorization: `Bearer ${params.apiKey}`,
      },
    });
    if (!response.ok) {
      throw new Error(`NEXUS API error (${response.status}) on GET ${path}`);
    }
    return response.json() as Promise<unknown>;
  }

  return {
    listExecutions: ({ status, limit }): Promise<unknown> => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (status !== undefined) qs.set('status', status);
      return fetchJson(`/executions/search?${qs.toString()}`);
    },
    inspectExecution: (executionId): Promise<unknown> =>
      fetchJson(`/executions/${encodeURIComponent(executionId)}`),
    listAgents: ({ status, limit }): Promise<unknown> => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (status !== undefined) qs.set('status', status);
      return fetchJson(`/agents?${qs.toString()}`);
    },
    listPendingApprovals: (limit): Promise<unknown> =>
      fetchJson(`/approvals?status=pending&limit=${limit}`),
  };
}

export class NexusMcpController {
  private readonly server: McpServer;
  private readonly readOnly: boolean;
  private readonly expectedApiKey: string;
  private readonly provider: NexusMcpDataProvider;
  private readonly auditEntries: McpAuditEntry[] = [];
  private readonly onAuditLog?: ((entry: McpAuditEntry) => void) | undefined;

  constructor(config: NexusMcpServerConfig) {
    this.readOnly = config.readOnly ?? true;
    this.expectedApiKey = config.expectedApiKey;
    this.onAuditLog = config.onAuditLog;
    this.provider =
      config.dataProvider ??
      createHttpMcpDataProvider({
        apiBaseUrl: config.apiBaseUrl,
        apiKey: config.expectedApiKey,
        fetchImpl: config.fetchImpl,
      });

    this.server = new McpServer({
      name: 'nexus-mcp-server',
      version: '1.0.0',
    });

    this.registerBuiltinTools();
  }

  getMcpServer(): McpServer {
    return this.server;
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  getAuditLog(): readonly McpAuditEntry[] {
    return [...this.auditEntries];
  }

  private recordAudit(entry: McpAuditEntry): void {
    this.auditEntries.push(entry);
    this.onAuditLog?.(entry);
  }

  private registerBuiltinTools(): void {
    this.server.registerTool(
      'nexus_executions_list',
      {
        title: 'List NEXUS Executions',
        description:
          'List workflow executions filtered by status (read-only). Example: { "status": "failed", "limit": 10 }',
        inputSchema: {
          status: z.enum(['pending', 'running', 'completed', 'failed', 'cancelled']).optional(),
          limit: z.number().int().min(1).max(100).default(20),
          headers: z.record(z.string(), z.string().optional()).optional(),
        },
        annotations: { readOnlyHint: true, destructiveHint: false },
      },
      async (args) =>
        this.executeToolCall('nexus_executions_list', args.headers, () =>
          this.provider.listExecutions({ status: args.status, limit: args.limit })
        )
    );

    this.server.registerTool(
      'nexus_executions_inspect',
      {
        title: 'Inspect Execution Details',
        description:
          'Inspect execution trace steps, status, and cost breakdown by executionId (read-only). Example: { "executionId": "exec-uuid" }',
        inputSchema: {
          executionId: z.string().min(1),
          headers: z.record(z.string(), z.string().optional()).optional(),
        },
        annotations: { readOnlyHint: true, destructiveHint: false },
      },
      async (args) =>
        this.executeToolCall('nexus_executions_inspect', args.headers, () =>
          this.provider.inspectExecution(args.executionId)
        )
    );

    this.server.registerTool(
      'nexus_agents_list',
      {
        title: 'List NEXUS Agents',
        description:
          'List registered AI agents, versions, and environment status (read-only). Example: { "status": "production", "limit": 20 }',
        inputSchema: {
          status: z.enum(['draft', 'staging', 'production']).optional(),
          limit: z.number().int().min(1).max(100).default(20),
          headers: z.record(z.string(), z.string().optional()).optional(),
        },
        annotations: { readOnlyHint: true, destructiveHint: false },
      },
      async (args) =>
        this.executeToolCall('nexus_agents_list', args.headers, () =>
          this.provider.listAgents({ status: args.status, limit: args.limit })
        )
    );

    this.server.registerTool(
      'nexus_approvals_pending',
      {
        title: 'List Pending Approvals',
        description:
          'List pending human-in-the-loop approval requests awaiting operator review (read-only). Example: { "limit": 10 }',
        inputSchema: {
          limit: z.number().int().min(1).max(100).default(20),
          headers: z.record(z.string(), z.string().optional()).optional(),
        },
        annotations: { readOnlyHint: true, destructiveHint: false },
      },
      async (args) =>
        this.executeToolCall('nexus_approvals_pending', args.headers, () =>
          this.provider.listPendingApprovals(args.limit)
        )
    );
  }

  async invokeToolForTest(
    toolName: (typeof NEXUS_MCP_READONLY_TOOLS)[number] | 'nexus_mutating_action',
    params: {
      readonly headers?: Readonly<Record<string, string | undefined>> | undefined;
      readonly executionId?: string | undefined;
      readonly status?: string | undefined;
      readonly limit?: number | undefined;
    }
  ): Promise<CallToolResult> {
    if (toolName === 'nexus_mutating_action') {
      return this.executeToolCall(
        toolName,
        params.headers,
        () => Promise.resolve({ mutated: true }),
        true
      );
    }

    switch (toolName) {
      case 'nexus_executions_list':
        return this.executeToolCall(toolName, params.headers, () =>
          this.provider.listExecutions({ status: params.status, limit: params.limit ?? 20 })
        );
      case 'nexus_executions_inspect':
        return this.executeToolCall(toolName, params.headers, () =>
          this.provider.inspectExecution(params.executionId ?? '')
        );
      case 'nexus_agents_list':
        return this.executeToolCall(toolName, params.headers, () =>
          this.provider.listAgents({ status: params.status, limit: params.limit ?? 20 })
        );
      case 'nexus_approvals_pending':
        return this.executeToolCall(toolName, params.headers, () =>
          this.provider.listPendingApprovals(params.limit ?? 20)
        );
    }
  }

  private async executeToolCall(
    toolName: string,
    headers: Readonly<Record<string, string | undefined>> | undefined,
    runner: () => Promise<unknown>,
    isMutating = false
  ): Promise<CallToolResult> {
    const startedAt = Date.now();
    const providedKey = extractMcpApiKey(headers);
    const fingerprint = providedKey !== null ? hashApiKeyFingerprint(providedKey) : null;

    if (this.readOnly && isMutating) {
      this.recordAudit({
        timestamp: new Date().toISOString(),
        toolName,
        outcome: 'denied',
        keyFingerprint: fingerprint,
        readOnlyEnforced: true,
        durationMs: Date.now() - startedAt,
        reason: 'Read-only MCP mode rejects mutating operations by default',
      });
      return {
        isError: true,
        content: [{ type: 'text', text: 'Forbidden: MCP server enforces read-only permissions' }],
      };
    }

    if (!verifyMcpApiKey({ providedKey, expectedApiKey: this.expectedApiKey })) {
      this.recordAudit({
        timestamp: new Date().toISOString(),
        toolName,
        outcome: 'denied',
        keyFingerprint: fingerprint,
        readOnlyEnforced: this.readOnly,
        durationMs: Date.now() - startedAt,
        reason: 'Invalid or missing MCP API key header (X-Nexus-Api-Key or Bearer)',
      });
      return {
        isError: true,
        content: [{ type: 'text', text: 'Unauthorized: invalid or missing MCP API key header' }],
      };
    }

    try {
      const result = await runner();
      this.recordAudit({
        timestamp: new Date().toISOString(),
        toolName,
        outcome: 'allowed',
        keyFingerprint: fingerprint,
        readOnlyEnforced: this.readOnly,
        durationMs: Date.now() - startedAt,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unknown MCP tool failure';
      this.recordAudit({
        timestamp: new Date().toISOString(),
        toolName,
        outcome: 'error',
        keyFingerprint: fingerprint,
        readOnlyEnforced: this.readOnly,
        durationMs: Date.now() - startedAt,
        reason: msg,
      });
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
      };
    }
  }
}
