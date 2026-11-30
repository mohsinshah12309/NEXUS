/**
 * @nexus/shared - Domain Types
 * Phase 2: Strict TypeScript Configuration
 * All types use discriminated unions and branded IDs.
 */

export type OrganizationId = string & { readonly __brand: unique symbol };
export type UserId = string & { readonly __brand: unique symbol };
export type AgentId = string & { readonly __brand: unique symbol };
export type ExecutionId = string & { readonly __brand: unique symbol };
export type WorkflowId = string & { readonly __brand: unique symbol };

export interface Organization {
  readonly id: OrganizationId;
  readonly name: string;
  readonly slug: string;
  readonly plan: 'free' | 'starter' | 'professional' | 'enterprise';
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface User {
  readonly id: UserId;
  readonly organizationId: OrganizationId;
  readonly email: string;
  readonly role: 'admin' | 'developer' | 'viewer' | 'approver';
  readonly createdAt: Date;
}

export type AgentStatus = 'draft' | 'staging' | 'production';

export interface Agent {
  readonly id: AgentId;
  readonly organizationId: OrganizationId;
  readonly name: string;
  readonly description: string;
  readonly status: AgentStatus;
  readonly version: number;
  readonly modelConfig: ModelConfig;
  readonly toolPermissions: readonly string[];
  readonly budgetLimit: number;
  readonly createdBy: UserId;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ModelConfig {
  readonly provider: 'ollama' | 'groq' | 'openai';
  readonly model: string;
  readonly temperature: number;
  readonly maxTokens: number;
}

export type ExecutionStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface Execution {
  readonly id: ExecutionId;
  readonly workflowVersionId: string;
  readonly organizationId: OrganizationId;
  readonly status: ExecutionStatus;
  readonly startedAt: Date;
  readonly completedAt?: Date;
  readonly totalCost: number;
  readonly totalTokens: number;
}

export interface ExecutionStep {
  readonly id: string;
  readonly executionId: ExecutionId;
  readonly stepName: string;
  readonly agentId: AgentId;
  readonly toolId?: string;
  readonly input: unknown;
  readonly output: unknown;
  readonly status: ExecutionStatus;
  readonly durationMs: number;
  readonly retryCount: number;
  readonly error?: string;
}

export interface ApprovalRequest {
  readonly id: string;
  readonly executionId: ExecutionId;
  readonly action: string;
  readonly reason: string;
  readonly riskLevel: 'low' | 'medium' | 'high';
  readonly status: 'pending' | 'approved' | 'rejected' | 'expired';
  readonly proposedBy: AgentId;
  readonly decidedBy?: UserId;
  readonly decidedAt?: Date;
  readonly comment?: string;
}

export interface CostRecord {
  readonly executionId: ExecutionId;
  readonly llmCost: number;
  readonly toolCost: number;
  readonly infrastructureCost: number;
  readonly total: number;
  readonly currency: 'USD';
}

export interface HealthStatus {
  readonly status: 'ok' | 'degraded' | 'down';
  readonly service: string;
  readonly timestamp: Date;
  readonly checks: Record<string, boolean>;
}

export * from './database/mongo';
export * from './database/collections';
export * from './database/postgres';
export * from './database/schema';
export * from './database/uri';
