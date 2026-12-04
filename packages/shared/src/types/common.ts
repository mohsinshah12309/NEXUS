/**
 * @nexus/shared - Common Domain Primitives, Branded IDs, & JSON Schema Types
 * Phase 6: Shared TypeScript Types Package
 */

export type OrganizationId = string & { readonly __brand: 'OrganizationId' };
export type OrganizationMembershipId = string & { readonly __brand: 'OrganizationMembershipId' };
export type OrganizationInviteId = string & { readonly __brand: 'OrganizationInviteId' };
export type UserId = string & { readonly __brand: 'UserId' };
export type RoleId = string & { readonly __brand: 'RoleId' };
export type PermissionId = string & { readonly __brand: 'PermissionId' };
export type RefreshTokenId = string & { readonly __brand: 'RefreshTokenId' };
export type AgentId = string & { readonly __brand: 'AgentId' };
export type AgentVersionId = string & { readonly __brand: 'AgentVersionId' };
export type AgentCredentialId = string & { readonly __brand: 'AgentCredentialId' };
export type ToolId = string & { readonly __brand: 'ToolId' };
export type WorkflowId = string & { readonly __brand: 'WorkflowId' };
export type WorkflowVersionId = string & { readonly __brand: 'WorkflowVersionId' };
export type ExecutionId = string & { readonly __brand: 'ExecutionId' };
export type ExecutionStepId = string & { readonly __brand: 'ExecutionStepId' };
export type ApprovalRequestId = string & { readonly __brand: 'ApprovalRequestId' };
export type EvaluationCaseId = string & { readonly __brand: 'EvaluationCaseId' };
export type EvaluationRunId = string & { readonly __brand: 'EvaluationRunId' };
export type BudgetLimitId = string & { readonly __brand: 'BudgetLimitId' };

function requireNonEmptyId(id: string, label: string): string {
  const trimmed = id.trim();
  if (trimmed.length === 0) {
    throw new Error(`${label} must be a non-empty identifier.`);
  }
  return trimmed;
}

export function asOrganizationId(id: string): OrganizationId {
  return requireNonEmptyId(id, 'OrganizationId') as OrganizationId;
}

export function asOrganizationMembershipId(id: string): OrganizationMembershipId {
  return requireNonEmptyId(id, 'OrganizationMembershipId') as OrganizationMembershipId;
}

export function asOrganizationInviteId(id: string): OrganizationInviteId {
  return requireNonEmptyId(id, 'OrganizationInviteId') as OrganizationInviteId;
}

export function asUserId(id: string): UserId {
  return requireNonEmptyId(id, 'UserId') as UserId;
}

export function asRoleId(id: string): RoleId {
  return requireNonEmptyId(id, 'RoleId') as RoleId;
}

export function asPermissionId(id: string): PermissionId {
  return requireNonEmptyId(id, 'PermissionId') as PermissionId;
}

export function asRefreshTokenId(id: string): RefreshTokenId {
  return requireNonEmptyId(id, 'RefreshTokenId') as RefreshTokenId;
}

export function asAgentId(id: string): AgentId {
  return requireNonEmptyId(id, 'AgentId') as AgentId;
}

export function asAgentVersionId(id: string): AgentVersionId {
  return requireNonEmptyId(id, 'AgentVersionId') as AgentVersionId;
}

export function asAgentCredentialId(id: string): AgentCredentialId {
  return requireNonEmptyId(id, 'AgentCredentialId') as AgentCredentialId;
}

export function asToolId(id: string): ToolId {
  return requireNonEmptyId(id, 'ToolId') as ToolId;
}

export function asWorkflowId(id: string): WorkflowId {
  return requireNonEmptyId(id, 'WorkflowId') as WorkflowId;
}

export function asWorkflowVersionId(id: string): WorkflowVersionId {
  return requireNonEmptyId(id, 'WorkflowVersionId') as WorkflowVersionId;
}

export function asExecutionId(id: string): ExecutionId {
  return requireNonEmptyId(id, 'ExecutionId') as ExecutionId;
}

export function asExecutionStepId(id: string): ExecutionStepId {
  return requireNonEmptyId(id, 'ExecutionStepId') as ExecutionStepId;
}

export function asApprovalRequestId(id: string): ApprovalRequestId {
  return requireNonEmptyId(id, 'ApprovalRequestId') as ApprovalRequestId;
}

export function asEvaluationCaseId(id: string): EvaluationCaseId {
  return requireNonEmptyId(id, 'EvaluationCaseId') as EvaluationCaseId;
}

export function asEvaluationRunId(id: string): EvaluationRunId {
  return requireNonEmptyId(id, 'EvaluationRunId') as EvaluationRunId;
}

export function asBudgetLimitId(id: string): BudgetLimitId {
  return requireNonEmptyId(id, 'BudgetLimitId') as BudgetLimitId;
}

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export type JsonSchemaPrimitiveType =
  'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object' | 'null';

export interface JsonSchemaObject {
  readonly $schema?: string | undefined;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly type: JsonSchemaPrimitiveType;
  readonly format?: 'uuid' | 'email' | 'date-time' | 'uri' | undefined;
  readonly enum?: readonly string[] | undefined;
  readonly minimum?: number | undefined;
  readonly maximum?: number | undefined;
  readonly minLength?: number | undefined;
  readonly maxLength?: number | undefined;
  readonly nullable?: boolean | undefined;
  readonly items?: JsonSchemaObject | undefined;
  readonly properties?: Readonly<Record<string, JsonSchemaObject>> | undefined;
  readonly required?: readonly string[] | undefined;
  readonly additionalProperties?: boolean | JsonSchemaObject | undefined;
}

export type TransitionResult<TState> =
  { readonly ok: true; readonly state: TState } | { readonly ok: false; readonly reason: string };

export type DependencyStatus = 'up' | 'down' | 'unconfigured';

export interface DependencyHealth {
  readonly status: DependencyStatus;
  readonly latencyMs: number;
  readonly message: string;
}

export interface HealthStatus {
  readonly status: 'ok' | 'degraded' | 'down';
  readonly service: string;
  readonly timestamp: Date;
  readonly checks: Record<string, boolean>;
  readonly dependencies?: Readonly<Record<string, DependencyHealth>>;
}
