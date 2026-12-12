/**
 * @nexus/shared - Tool Registry & Policy Evaluation Types
 * Phase 6: Shared TypeScript Types Package
 */

import type { AgentId, JsonSchemaObject, OrganizationId, ToolId } from './common';

export type ToolRiskLevel = 'low' | 'medium' | 'high';
export type ToolProvider = 'internal' | 'http' | 'mcp';
export type ToolCategory = 'database' | 'http' | 'file' | 'notification' | 'compute';

export interface ToolExample {
  readonly description: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly output: Readonly<Record<string, unknown>>;
}

export const BUILTIN_TOOL_IDS = {
  'read-logs': '00000000-0000-4000-8000-000000000001',
  'read-deployments': '00000000-0000-4000-8000-000000000002',
  'read-runbooks': '00000000-0000-4000-8000-000000000003',
  'restart-service': '00000000-0000-4000-8000-000000000004',
  'rollback-deployment': '00000000-0000-4000-8000-000000000005',
  'send-notification': '00000000-0000-4000-8000-000000000006',
  'scale-resource': '00000000-0000-4000-8000-000000000007',
} as const;

export const BUILTIN_TOOL_NAMES: readonly (keyof typeof BUILTIN_TOOL_IDS)[] = [
  'read-logs',
  'read-deployments',
  'read-runbooks',
  'restart-service',
  'rollback-deployment',
  'send-notification',
  'scale-resource',
];

export interface Tool {
  readonly id: ToolId;
  readonly organizationId?: OrganizationId | undefined;
  readonly name: string;
  readonly description: string;
  readonly category: ToolCategory;
  readonly provider: ToolProvider;
  readonly riskLevel: ToolRiskLevel;
  readonly isIrreversible: boolean;
  readonly requiresDoubleApproval?: boolean | undefined;
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
  readonly examples?: readonly ToolExample[] | undefined;
  readonly endpoint?: string | undefined;
}

/**
 * Determine approval count required before executing a tool.
 * Irreversible tools require double approval (2 independent approvals);
 * high-risk reversible tools require single approval (1).
 */
export function getRequiredApprovalsForTool(
  tool: Pick<Tool, 'riskLevel' | 'isIrreversible'>
): number {
  if (tool.isIrreversible) {
    return 2;
  }
  if (tool.riskLevel === 'high') {
    return 1;
  }
  return 0;
}

export interface ToolPermission {
  readonly agentId: AgentId;
  readonly toolId: ToolId;
  readonly organizationId: OrganizationId;
  readonly allowed: boolean;
  readonly requiresApproval: boolean;
  readonly grantedAt: Date;
}

export interface ToolCall {
  readonly id: string;
  readonly toolId: ToolId;
  readonly agentId: AgentId;
  readonly idempotencyKey: string;
  readonly input: unknown;
  readonly requestedAt: Date;
}

export type ToolResult =
  | {
      readonly ok: true;
      readonly callId: string;
      readonly toolId: ToolId;
      readonly output: unknown;
      readonly durationMs: number;
    }
  | {
      readonly ok: false;
      readonly callId: string;
      readonly toolId: ToolId;
      readonly error: string;
      readonly code?: string | undefined;
      readonly retryable: boolean;
      readonly durationMs: number;
    };

export interface ActionRequest {
  readonly agentId: AgentId;
  readonly organizationId: OrganizationId;
  readonly action: string;
  readonly resource: string;
  readonly riskLevel: ToolRiskLevel;
}

export type PolicyDecision =
  | { readonly allowed: true; readonly reason?: string }
  | { readonly allowed: false; readonly reason: string; readonly requiresApproval?: boolean };
