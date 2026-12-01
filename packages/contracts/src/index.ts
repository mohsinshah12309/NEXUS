/**
 * @nexus/contracts - Zod Validation Schemas
 * Phase 2: Strict TypeScript Configuration
 * All API boundaries validated with Zod.
 */

import { z } from 'zod';

import type {
  AgentStatus,
  ApprovalStatus,
  ExecutionStatus,
  ModelProvider,
  ToolRiskLevel,
} from '@nexus/shared';

const MODEL_PROVIDERS = ['ollama', 'groq', 'openai'] as const satisfies readonly ModelProvider[];
const AGENT_STATUSES = ['draft', 'staging', 'production'] as const satisfies readonly AgentStatus[];
const EXECUTION_STATUSES = [
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly ExecutionStatus[];
const RISK_LEVELS = ['low', 'medium', 'high'] as const satisfies readonly ToolRiskLevel[];
const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'expired',
] as const satisfies readonly ApprovalStatus[];

// ── Common ──
export const UUIDSchema = z.string().uuid();
export const NonEmptyString = z.string().min(1);

// ── Agent Schemas ──
export const CreateAgentRequest = z.object({
  name: NonEmptyString,
  description: z.string().max(500),
  modelConfig: z.object({
    provider: z.enum(MODEL_PROVIDERS),
    model: NonEmptyString,
    temperature: z.number().min(0).max(2),
    maxTokens: z.number().int().positive().max(128000),
  }),
  toolPermissions: z.array(NonEmptyString).default([]),
  budgetLimit: z.number().positive(),
});

export const UpdateAgentRequest = CreateAgentRequest.partial();

export const AgentResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  name: NonEmptyString,
  description: z.string(),
  status: z.enum(AGENT_STATUSES),
  version: z.number(),
  modelConfig: z.object({
    provider: z.enum(MODEL_PROVIDERS),
    model: z.string(),
    temperature: z.number(),
    maxTokens: z.number(),
  }),
  toolPermissions: z.array(z.string()),
  budgetLimit: z.number(),
  createdBy: UUIDSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

// ── Workflow Schemas ──
export const WorkflowStepSchema = z.object({
  stepId: NonEmptyString,
  agentId: UUIDSchema,
  toolId: UUIDSchema.optional(),
  inputMapping: z.record(z.string()).default({}),
  outputMapping: z.record(z.string()).default({}),
  dependsOn: z.array(NonEmptyString).default([]),
  retryPolicy: z
    .object({
      maximumAttempts: z.number().int().positive().max(10),
      initialInterval: z.string(),
      backoffCoefficient: z.number().positive(),
    })
    .default({ maximumAttempts: 5, initialInterval: '1s', backoffCoefficient: 2 }),
  timeout: z.string(),
  compensationAction: z.string().optional(),
});

export const WorkflowTriggerSchema = z.object({
  type: z.enum(['webhook', 'schedule', 'manual']),
  config: z.record(z.string()),
});

export const CreateWorkflowRequest = z.object({
  name: NonEmptyString,
  description: z.string().max(500),
  steps: z.array(WorkflowStepSchema),
  triggers: z.array(WorkflowTriggerSchema),
});

export const WorkflowResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  name: z.string(),
  description: z.string(),
  steps: z.array(WorkflowStepSchema),
  triggers: z.array(WorkflowTriggerSchema),
  version: z.number(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

// ── Execution Schemas ──
export const CreateExecutionRequest = z.object({
  workflowVersionId: UUIDSchema,
  input: z.record(z.string(), z.unknown()).default({}),
});

export const ExecutionResponse = z.object({
  id: UUIDSchema,
  workflowVersionId: UUIDSchema,
  organizationId: UUIDSchema,
  status: z.enum(EXECUTION_STATUSES),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime().optional(),
  totalCost: z.number(),
  totalTokens: z.number(),
});

// ── Approval Schemas ──
export const ApprovalDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().optional(),
});

export const ApprovalRequestSchema = z.object({
  id: UUIDSchema,
  executionId: UUIDSchema,
  action: z.string(),
  reason: z.string(),
  riskLevel: z.enum(RISK_LEVELS),
  status: z.enum(APPROVAL_STATUSES),
  proposedBy: UUIDSchema,
});

// ── Health ──
export const HealthResponse = z.object({
  status: z.enum(['ok', 'degraded', 'down']),
  service: z.string(),
  timestamp: z.string().datetime(),
  checks: z.record(z.boolean()),
});

// ── Exported Types ──
export type CreateAgentRequestDTO = z.infer<typeof CreateAgentRequest>;
export type UpdateAgentRequestDTO = z.infer<typeof UpdateAgentRequest>;
export type AgentResponseDTO = z.infer<typeof AgentResponse>;
export type CreateWorkflowRequestDTO = z.infer<typeof CreateWorkflowRequest>;
export type WorkflowResponseDTO = z.infer<typeof WorkflowResponse>;
export type CreateExecutionRequestDTO = z.infer<typeof CreateExecutionRequest>;
export type ExecutionResponseDTO = z.infer<typeof ExecutionResponse>;
export type ApprovalDecisionDTO = z.infer<typeof ApprovalDecisionSchema>;
export type ApprovalRequestDTO = z.infer<typeof ApprovalRequestSchema>;
export type HealthResponseDTO = z.infer<typeof HealthResponse>;
