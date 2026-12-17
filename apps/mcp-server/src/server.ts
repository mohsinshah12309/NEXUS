/**
 * @nexus/mcp-server - NEXUS Model Context Protocol Server
 * Phase 55 & Phase 66: MCP Tool Server, Action Guards, Audit Logging & Interactive MCP App UI
 */

import crypto from 'node:crypto';

// eslint-disable-next-line import/no-unresolved -- NodeNext ESM subpath export in @modelcontextprotocol/sdk
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
// eslint-disable-next-line import/no-unresolved -- NodeNext ESM subpath export in @modelcontextprotocol/sdk
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import {
  NEXUS_MCP_APP_MIME_TYPE,
  NEXUS_MCP_APP_RESOURCE_URI,
  buildNexusOpsPanelHtml,
} from './ops-panel-app';

export { NEXUS_MCP_APP_MIME_TYPE, NEXUS_MCP_APP_RESOURCE_URI, buildNexusOpsPanelHtml };

export interface McpAuditEntry {
  readonly timestamp: string;
  readonly toolName: string;
  readonly outcome: 'allowed' | 'denied' | 'error';
  readonly keyFingerprint: string | null;
  readonly readOnlyEnforced: boolean;
  readonly durationMs: number;
  readonly reason?: string | undefined;
}

export interface TriggerIncidentInput {
  readonly title: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
  readonly description: string;
  readonly source?: string | undefined;
  readonly autoApprove?: boolean | undefined;
}

export interface DecideApprovalInput {
  readonly approvalId: string;
  readonly decision: 'approve' | 'reject';
  readonly comment?: string | undefined;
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
  triggerIncident?(input: TriggerIncidentInput): Promise<unknown>;
  decideApproval?(input: DecideApprovalInput): Promise<unknown>;
}

export interface NexusMcpServerConfig {
  readonly apiBaseUrl: string;
  readonly expectedApiKey: string;
  readonly readOnly?: boolean | undefined;
  readonly defaultApiKey?: string | undefined;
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

export const NEXUS_MCP_ACTION_TOOLS = ['nexus_incident_trigger', 'nexus_approval_decide'] as const;

export const NEXUS_MCP_APP_TOOL = 'nexus_ops_panel' as const;

export type NexusMcpToolName =
  | (typeof NEXUS_MCP_READONLY_TOOLS)[number]
  | (typeof NEXUS_MCP_ACTION_TOOLS)[number]
  | typeof NEXUS_MCP_APP_TOOL
  | 'nexus_mutating_action';

function hashApiKeyFingerprint(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex').slice(0, 12);
}

function toStructuredObject(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return { data: value };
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

  async function requestJson(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown
  ): Promise<unknown> {
    const response = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        'X-Nexus-Api-Key': params.apiKey,
        Authorization: `Bearer ${params.apiKey}`,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      throw new Error(`NEXUS API error (${response.status}) on ${method} ${path}`);
    }
    return response.json() as Promise<unknown>;
  }

  return {
    listExecutions: ({ status, limit }): Promise<unknown> => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (status !== undefined) qs.set('status', status);
      return requestJson('GET', `/executions/search?${qs.toString()}`);
    },
    inspectExecution: (executionId): Promise<unknown> =>
      requestJson('GET', `/executions/${encodeURIComponent(executionId)}`),
    listAgents: ({ status, limit }): Promise<unknown> => {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (status !== undefined) qs.set('status', status);
      return requestJson('GET', `/agents?${qs.toString()}`);
    },
    listPendingApprovals: (limit): Promise<unknown> =>
      requestJson('GET', `/approvals/pending?limit=${limit}`),
    triggerIncident: (input): Promise<unknown> =>
      requestJson('POST', '/incidents', {
        title: input.title,
        severity: input.severity,
        description: input.description,
        source: input.source ?? 'mcp',
        ...(input.autoApprove !== undefined ? { autoApprove: input.autoApprove } : {}),
      }),
    decideApproval: (input): Promise<unknown> =>
      requestJson('POST', `/approvals/${encodeURIComponent(input.approvalId)}/decision`, {
        decision: input.decision,
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
      }),
  };
}

export class NexusMcpController {
  private readonly server: McpServer;
  private readonly readOnly: boolean;
  private readonly expectedApiKey: string;
  private readonly defaultApiKey: string | undefined;
  private readonly provider: NexusMcpDataProvider;
  private readonly auditEntries: McpAuditEntry[] = [];
  private readonly onAuditLog?: ((entry: McpAuditEntry) => void) | undefined;

  constructor(config: NexusMcpServerConfig) {
    this.readOnly = config.readOnly ?? true;
    this.expectedApiKey = config.expectedApiKey;
    this.defaultApiKey = config.defaultApiKey;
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

    this.registerBuiltinResources();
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

  private registerBuiltinResources(): void {
    this.server.registerResource(
      'nexus_ops_panel_ui',
      NEXUS_MCP_APP_RESOURCE_URI,
      {
        title: 'NEXUS Operations Panel',
        description:
          'Interactive self-contained MCP App HTML UI for inspecting NEXUS executions, agents, and pending approvals.',
        mimeType: NEXUS_MCP_APP_MIME_TYPE,
        _meta: {
          ui: {
            prefersBorder: true,
          },
        },
      },
      async (uri) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: NEXUS_MCP_APP_MIME_TYPE,
            text: buildNexusOpsPanelHtml(),
            _meta: {
              ui: {
                prefersBorder: true,
              },
            },
          },
        ],
      })
    );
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
        _meta: { ui: { visibility: ['model', 'app'] } },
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
        _meta: { ui: { visibility: ['model', 'app'] } },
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
        _meta: { ui: { visibility: ['model', 'app'] } },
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
        _meta: { ui: { visibility: ['model', 'app'] } },
      },
      async (args) =>
        this.executeToolCall('nexus_approvals_pending', args.headers, () =>
          this.provider.listPendingApprovals(args.limit)
        )
    );

    this.server.registerTool(
      'nexus_incident_trigger',
      {
        title: 'Trigger NEXUS Incident',
        description:
          'Create and trigger a NEXUS incident workflow (mutating; requires explicit readOnly: false guard override).',
        inputSchema: {
          title: z.string().min(1),
          severity: z.enum(['low', 'medium', 'high', 'critical']),
          description: z.string().min(1),
          source: z.string().optional(),
          autoApprove: z.boolean().optional(),
          headers: z.record(z.string(), z.string().optional()).optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: false },
        _meta: { ui: { visibility: ['model', 'app'] } },
      },
      async (args) =>
        this.executeToolCall(
          'nexus_incident_trigger',
          args.headers,
          () =>
            this.runTriggerIncident({
              title: args.title,
              severity: args.severity,
              description: args.description,
              source: args.source,
              autoApprove: args.autoApprove,
            }),
          true
        )
    );

    this.server.registerTool(
      'nexus_approval_decide',
      {
        title: 'Decide Pending Approval',
        description:
          'Approve or reject a pending NEXUS human-in-the-loop approval request (mutating; requires explicit readOnly: false guard override).',
        inputSchema: {
          approvalId: z.string().min(1),
          decision: z.enum(['approve', 'reject']),
          comment: z.string().optional(),
          headers: z.record(z.string(), z.string().optional()).optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: true },
        _meta: { ui: { visibility: ['model', 'app'] } },
      },
      async (args) =>
        this.executeToolCall(
          'nexus_approval_decide',
          args.headers,
          () =>
            this.runDecideApproval({
              approvalId: args.approvalId,
              decision: args.decision,
              comment: args.comment,
            }),
          true
        )
    );

    this.server.registerTool(
      NEXUS_MCP_APP_TOOL,
      {
        title: 'NEXUS Operations Panel',
        description:
          'Open the interactive NEXUS Operations Panel MCP App showing live executions, agents, and pending approvals.',
        inputSchema: {
          view: z.enum(['overview', 'executions', 'approvals', 'agents']).optional(),
          limit: z.number().int().min(1).max(50).optional(),
          headers: z.record(z.string(), z.string().optional()).optional(),
        },
        annotations: { readOnlyHint: true, destructiveHint: false },
        _meta: {
          ui: {
            resourceUri: NEXUS_MCP_APP_RESOURCE_URI,
            visibility: ['model', 'app'],
          },
          'com.google.antigravity/ui': {
            entrypoints: [
              { type: 'aux_pane', title: 'NEXUS Ops' },
              { type: 'global', title: 'NEXUS Ops' },
            ],
          },
        },
      },
      async (args) =>
        this.executeOpsPanelCall(args.headers, {
          view: args.view ?? 'overview',
          limit: args.limit ?? 10,
        })
    );
  }

  private async runTriggerIncident(input: TriggerIncidentInput): Promise<unknown> {
    if (this.provider.triggerIncident === undefined) {
      throw new Error('Data provider does not implement triggerIncident');
    }
    return this.provider.triggerIncident(input);
  }

  private async runDecideApproval(input: DecideApprovalInput): Promise<unknown> {
    if (this.provider.decideApproval === undefined) {
      throw new Error('Data provider does not implement decideApproval');
    }
    return this.provider.decideApproval(input);
  }

  private async buildOpsPanelSnapshot(params: {
    readonly view: 'overview' | 'executions' | 'approvals' | 'agents';
    readonly limit: number;
  }): Promise<Record<string, unknown>> {
    const [execRes, agentRes, approvalRes] = await Promise.allSettled([
      this.provider.listExecutions({ limit: params.limit }),
      this.provider.listAgents({ limit: params.limit }),
      this.provider.listPendingApprovals(params.limit),
    ]);

    const errors: Record<string, string> = {};
    const executions =
      execRes.status === 'fulfilled'
        ? execRes.value
        : ((errors['executions'] =
            execRes.reason instanceof Error ? execRes.reason.message : String(execRes.reason)),
          { items: [] });
    const agents =
      agentRes.status === 'fulfilled'
        ? agentRes.value
        : ((errors['agents'] =
            agentRes.reason instanceof Error ? agentRes.reason.message : String(agentRes.reason)),
          { items: [] });
    const pendingApprovals =
      approvalRes.status === 'fulfilled'
        ? approvalRes.value
        : ((errors['pendingApprovals'] =
            approvalRes.reason instanceof Error
              ? approvalRes.reason.message
              : String(approvalRes.reason)),
          { items: [] });

    return {
      view: params.view,
      readOnly: this.readOnly,
      generatedAt: new Date().toISOString(),
      executions,
      agents,
      pendingApprovals,
      errors,
    };
  }

  private async executeOpsPanelCall(
    headers: Readonly<Record<string, string | undefined>> | undefined,
    params: {
      readonly view: 'overview' | 'executions' | 'approvals' | 'agents';
      readonly limit: number;
    }
  ): Promise<CallToolResult> {
    const startedAt = Date.now();
    const providedKey = extractMcpApiKey(headers, this.defaultApiKey);
    const fingerprint = providedKey !== null ? hashApiKeyFingerprint(providedKey) : null;

    if (!verifyMcpApiKey({ providedKey, expectedApiKey: this.expectedApiKey })) {
      this.recordAudit({
        timestamp: new Date().toISOString(),
        toolName: NEXUS_MCP_APP_TOOL,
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
      const snapshot = await this.buildOpsPanelSnapshot(params);
      this.recordAudit({
        timestamp: new Date().toISOString(),
        toolName: NEXUS_MCP_APP_TOOL,
        outcome: 'allowed',
        keyFingerprint: fingerprint,
        readOnlyEnforced: this.readOnly,
        durationMs: Date.now() - startedAt,
      });

      return {
        content: [
          {
            type: 'text',
            text: `NEXUS Operations Panel snapshot (view=${params.view}, readOnly=${String(this.readOnly)}).`,
          },
        ],
        structuredContent: snapshot,
      };
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Unknown MCP App snapshot failure';
      this.recordAudit({
        timestamp: new Date().toISOString(),
        toolName: NEXUS_MCP_APP_TOOL,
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

  async invokeToolForTest(
    toolName: NexusMcpToolName,
    params: {
      readonly headers?: Readonly<Record<string, string | undefined>> | undefined;
      readonly executionId?: string | undefined;
      readonly status?: string | undefined;
      readonly limit?: number | undefined;
      readonly title?: string | undefined;
      readonly severity?: 'low' | 'medium' | 'high' | 'critical' | undefined;
      readonly description?: string | undefined;
      readonly source?: string | undefined;
      readonly autoApprove?: boolean | undefined;
      readonly approvalId?: string | undefined;
      readonly decision?: 'approve' | 'reject' | undefined;
      readonly comment?: string | undefined;
      readonly view?: 'overview' | 'executions' | 'approvals' | 'agents' | undefined;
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
      case 'nexus_incident_trigger':
        return this.executeToolCall(
          toolName,
          params.headers,
          () =>
            this.runTriggerIncident({
              title: params.title ?? 'MCP Incident',
              severity: params.severity ?? 'high',
              description: params.description ?? 'Triggered via MCP',
              source: params.source,
              autoApprove: params.autoApprove,
            }),
          true
        );
      case 'nexus_approval_decide':
        return this.executeToolCall(
          toolName,
          params.headers,
          () =>
            this.runDecideApproval({
              approvalId: params.approvalId ?? '',
              decision: params.decision ?? 'approve',
              comment: params.comment,
            }),
          true
        );
      case 'nexus_ops_panel':
        return this.executeOpsPanelCall(params.headers, {
          view: params.view ?? 'overview',
          limit: params.limit ?? 10,
        });
    }
  }

  private async executeToolCall(
    toolName: string,
    headers: Readonly<Record<string, string | undefined>> | undefined,
    runner: () => Promise<unknown>,
    isMutating = false
  ): Promise<CallToolResult> {
    const startedAt = Date.now();
    const providedKey = extractMcpApiKey(headers, this.defaultApiKey);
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
        structuredContent: toStructuredObject(result),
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
