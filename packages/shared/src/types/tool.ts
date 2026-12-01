/**
 * @nexus/shared - Tool Registry & Policy Evaluation Types
 * Phase 6: Shared TypeScript Types Package
 */

import type { AgentId, JsonSchemaObject, OrganizationId, ToolId } from './common';

export type ToolRiskLevel = 'low' | 'medium' | 'high';
export type ToolProvider = 'internal' | 'http' | 'mcp';
export type ToolCategory = 'database' | 'http' | 'file' | 'notification' | 'compute';

export interface Tool {
  readonly id: ToolId;
  readonly organizationId?: OrganizationId;
  readonly name: string;
  readonly description: string;
  readonly category: ToolCategory;
  readonly provider: ToolProvider;
  readonly riskLevel: ToolRiskLevel;
  readonly isIrreversible: boolean;
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
  readonly endpoint?: string;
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
