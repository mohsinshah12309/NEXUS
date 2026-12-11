/**
 * @nexus/contracts - Zod Validation Schemas & Inferred DTO Types
 * Phase 7: Zod Validation Contracts Package
 */

import { z } from 'zod';

import type {
  AgentStatus,
  ApprovalStatus,
  EvaluationRunStatus,
  ExecutionStatus,
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  IncidentWorkflowTriggerStatus,
  InviteStatus,
  JsonSchemaObject,
  ModelProvider,
  OrganizationPlan,
  Permission,
  PolicyRuleEffect,
  RoleName,
  ToolCategory,
  ToolProvider,
  ToolRiskLevel,
  WorkflowStatus,
} from '@nexus/shared';

const INCIDENT_SEVERITY_VALUES = [
  'critical',
  'high',
  'medium',
  'low',
] as const satisfies readonly IncidentSeverity[];
const INCIDENT_STATUS_VALUES = [
  'open',
  'triaging',
  'investigating',
  'resolved',
  'escalated',
] as const satisfies readonly IncidentStatus[];
const INCIDENT_SOURCE_VALUES = ['webhook', 'manual'] as const satisfies readonly IncidentSource[];
const INCIDENT_WORKFLOW_TRIGGER_STATUS_VALUES = [
  'not_requested',
  'triggered',
  'temporal_unavailable',
] as const satisfies readonly IncidentWorkflowTriggerStatus[];

const ROLE_NAMES = [
  'admin',
  'developer',
  'viewer',
  'approver',
] as const satisfies readonly RoleName[];
const PERMISSION_KEYS = [
  'agents:read',
  'agents:write',
  'agents:delete',
  'executions:read',
  'executions:write',
  'executions:approve',
  'workflows:read',
  'workflows:write',
  'evaluations:run',
  'settings:write',
] as const satisfies readonly Permission[];
const ORGANIZATION_PLANS = [
  'free',
  'starter',
  'professional',
  'enterprise',
] as const satisfies readonly OrganizationPlan[];
const INVITE_STATUSES = [
  'pending',
  'accepted',
  'revoked',
  'expired',
] as const satisfies readonly InviteStatus[];

const MODEL_PROVIDERS = [
  'ollama',
  'groq',
  'openai',
  'openrouter',
] as const satisfies readonly ModelProvider[];
const AGENT_STATUSES = ['draft', 'staging', 'production'] as const satisfies readonly AgentStatus[];
const WORKFLOW_STATUSES = [
  'draft',
  'active',
  'archived',
] as const satisfies readonly WorkflowStatus[];
const EXECUTION_STATUSES = [
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly ExecutionStatus[];
const RISK_LEVELS = ['low', 'medium', 'high'] as const satisfies readonly ToolRiskLevel[];
const TOOL_CATEGORIES = [
  'database',
  'http',
  'file',
  'notification',
  'compute',
] as const satisfies readonly ToolCategory[];
const TOOL_PROVIDERS = ['internal', 'http', 'mcp'] as const satisfies readonly ToolProvider[];
const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'expired',
  'revoked',
] as const satisfies readonly ApprovalStatus[];
const EVALUATION_RUN_STATUSES = [
  'pending',
  'running',
  'completed',
  'failed',
] as const satisfies readonly EvaluationRunStatus[];

// ── Common ──
export const UUIDSchema = z.string().uuid();
export const NonEmptyString = z.string().min(1);

export const ZodValidationIssueSchema = z.object({
  path: z.string(),
  message: z.string(),
  code: z.string(),
});

export const ApiErrorResponseSchema = z.object({
  status: z.literal('error'),
  message: z.string(),
  code: z.string().optional(),
  details: z.unknown().optional(),
});

// ── Agent Schemas ──
export const ModelConfigSchema = z.object({
  provider: z.enum(MODEL_PROVIDERS),
  model: NonEmptyString,
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().positive().max(128000),
});

export const AgentReadinessScorecardSchema = z.object({
  status: z.enum(['not_ready', 'ready_for_staging', 'production_ready']),
  evaluationPassed: z.boolean(),
  promptInjectionPassed: z.boolean(),
  passRate: z.number().min(0).max(1),
  readinessScore: z.number().min(0).max(100),
  minimumScoreThreshold: z.number().min(0).max(100).optional(),
  highRiskBlocked: z.boolean().optional(),
  categoryScores: z
    .object({
      tests: z.number().nonnegative(),
      eval: z.number().nonnegative(),
      security: z.number().nonnegative(),
      ops: z.number().nonnegative(),
    })
    .optional(),
  checklist: z
    .array(
      z.object({
        key: NonEmptyString,
        label: NonEmptyString,
        category: z.enum(['tests', 'eval', 'security', 'ops']),
        passed: z.boolean(),
        statusLabel: z.enum(['passed', 'failed', 'verified', 'pending', 'configured', 'missing']),
        weightPct: z.number().nonnegative(),
        earnedScore: z.number().nonnegative(),
        explanation: NonEmptyString,
      })
    )
    .optional(),
  checks: z.object({
    hasModelConfig: z.boolean(),
    hasPositiveBudget: z.boolean(),
    hasEvaluationPass: z.boolean(),
    hasPromptInjectionPass: z.boolean(),
  }),
  blockers: z.array(z.string()),
});

export const CreateAgentRequest = z.object({
  name: NonEmptyString.trim().max(120),
  description: z.string().max(500),
  prompt: z.string().max(10000).default(''),
  modelConfig: ModelConfigSchema,
  toolPermissions: z.array(NonEmptyString).default([]),
  budgetLimit: z.number().positive(),
});

export const UpdateAgentRequest = CreateAgentRequest.partial();

export const ListAgentsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(AGENT_STATUSES).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const PromoteAgentRequest = z.object({
  targetStatus: z.enum(AGENT_STATUSES),
  approvedBy: UUIDSchema.optional(),
  comment: z.string().max(500).optional(),
  canaryPercentage: z.number().int().min(0).max(100).optional(),
  canaryDurationMinutes: z.number().int().min(1).max(1440).optional(),
  releaseNotesSummary: z.string().max(500).optional(),
});

export const PromoteToStagingRequest = z.object({
  comment: z.string().max(500).optional(),
  releaseNotesSummary: z.string().max(500).optional(),
});

export const PromoteToProductionRequest = z.object({
  approvedBy: UUIDSchema.optional(),
  comment: z.string().max(500).optional(),
  canaryPercentage: z.number().int().min(0).max(100).optional(),
  canaryDurationMinutes: z.number().int().min(1).max(1440).optional(),
  releaseNotesSummary: z.string().max(500).optional(),
});

export const AgentReleaseNotesSchema = z.object({
  summary: NonEmptyString,
  promptChanged: z.boolean(),
  previousPrompt: z.string().nullable(),
  nextPrompt: z.string(),
  toolsAdded: z.array(z.string()),
  toolsRemoved: z.array(z.string()),
  modelChanged: z.boolean(),
  previousModel: ModelConfigSchema.nullable(),
  nextModel: ModelConfigSchema,
});

export const AgentReleaseResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  agentId: UUIDSchema,
  fromStatus: z.enum(AGENT_STATUSES),
  toStatus: z.enum(AGENT_STATUSES),
  versionNumber: z.number().int().positive(),
  previousVersionNumber: z.number().int().positive().nullable(),
  canaryPercentage: z.number().int().min(0).max(100),
  canaryDurationMinutes: z.number().int().min(1).max(1440),
  releaseNotes: AgentReleaseNotesSchema,
  reason: NonEmptyString,
  promotedBy: UUIDSchema,
  approvedBy: UUIDSchema.nullable(),
  isRollback: z.boolean(),
  createdAt: z.string().datetime(),
});

export const AgentResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  name: NonEmptyString,
  description: z.string(),
  prompt: z.string().optional(),
  status: z.enum(AGENT_STATUSES),
  version: z.number().int().positive(),
  modelConfig: ModelConfigSchema,
  toolPermissions: z.array(z.string()),
  budgetLimit: z.number().positive(),
  createdBy: UUIDSchema,
  readinessScorecard: AgentReadinessScorecardSchema.optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

// ── Phase 47 Agent Versioning & Rollback Schemas ──
export const AgentVersionResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  agentId: UUIDSchema,
  versionNumber: z.number().int().positive(),
  status: z.enum(AGENT_STATUSES),
  prompt: z.string(),
  modelConfig: ModelConfigSchema,
  toolPermissions: z.array(z.string()),
  budgetLimit: z.number().positive(),
  evaluationSummary: z.record(z.string(), z.unknown()),
  createdBy: UUIDSchema,
  createdAt: z.string().datetime(),
});

export const RollbackAgentRequest = z.object({
  reason: NonEmptyString.trim().min(3).max(500),
});

export const AgentExecutionContextSchema = z.object({
  executionContextId: UUIDSchema,
  idempotencyKeyPrefix: NonEmptyString,
  agentVersionNumber: z.number().int().positive(),
  regeneratedIdempotencyKeys: z.array(NonEmptyString),
  createdAt: z.string().datetime(),
});

export const RollbackAgentResponse = z.object({
  agent: AgentResponse,
  restoredFromVersionNumber: z.number().int().positive(),
  createdVersion: AgentVersionResponse,
  release: AgentReleaseResponse,
  newExecutionContext: AgentExecutionContextSchema,
});

export const DiffAgentVersionsQuery = z.object({
  from: NonEmptyString,
  to: NonEmptyString,
});

export const AgentVersionDiffResponse = z.object({
  agentId: UUIDSchema,
  fromVersionNumber: z.number().int().positive(),
  toVersionNumber: z.number().int().positive(),
  diff: AgentReleaseNotesSchema,
  budgetLimitChanged: z.boolean(),
  previousBudgetLimit: z.number().positive(),
  nextBudgetLimit: z.number().positive(),
});

export const PaginatedAgentsResponse = z.object({
  organizationId: UUIDSchema,
  items: z.array(AgentResponse),
  pagination: z.object({
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
    hasNext: z.boolean(),
  }),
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
      initialInterval: NonEmptyString,
      backoffCoefficient: z.number().positive(),
    })
    .default({ maximumAttempts: 5, initialInterval: '1s', backoffCoefficient: 2 }),
  timeout: NonEmptyString,
  compensationAction: z.string().optional(),
});

export const WorkflowTriggerSchema = z.object({
  type: z.enum(['webhook', 'schedule', 'manual']),
  config: z.record(z.string()),
});

export const WorkflowReactFlowNodeSchema = z.object({
  id: NonEmptyString,
  type: z.literal('workflowStep'),
  position: z.object({
    x: z.number(),
    y: z.number(),
  }),
  data: z.object({
    stepId: NonEmptyString,
    agentId: UUIDSchema,
    toolId: UUIDSchema.optional(),
    timeout: NonEmptyString,
    retryPolicy: z.object({
      maximumAttempts: z.number().int().positive().max(10),
      initialInterval: NonEmptyString,
      backoffCoefficient: z.number().positive(),
    }),
    compensationAction: z.string().optional(),
    level: z.number().int().nonnegative(),
    dependsOn: z.array(NonEmptyString),
  }),
});

export const WorkflowReactFlowEdgeSchema = z.object({
  id: NonEmptyString,
  source: NonEmptyString,
  target: NonEmptyString,
  type: z.literal('smoothstep'),
  animated: z.boolean(),
});

export const WorkflowVisualizationSchema = z.object({
  nodes: z.array(WorkflowReactFlowNodeSchema),
  edges: z.array(WorkflowReactFlowEdgeSchema),
  topologicalOrder: z.array(NonEmptyString),
});

export const CreateWorkflowRequest = z.object({
  name: NonEmptyString.trim().max(120),
  description: z.string().max(500),
  steps: z.array(WorkflowStepSchema).min(1),
  triggers: z.array(WorkflowTriggerSchema).min(1),
});

export const UpdateWorkflowRequest = CreateWorkflowRequest.partial();

export const ListWorkflowsQuery = z.object({
  status: z.enum(WORKFLOW_STATUSES).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const WorkflowResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  name: NonEmptyString,
  description: z.string(),
  status: z.enum(WORKFLOW_STATUSES).default('draft'),
  steps: z.array(WorkflowStepSchema),
  triggers: z.array(WorkflowTriggerSchema),
  version: z.number().int().positive(),
  activeVersionId: UUIDSchema.optional(),
  visualization: WorkflowVisualizationSchema.optional(),
  createdBy: UUIDSchema.optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const WorkflowVersionResponse = z.object({
  id: UUIDSchema,
  workflowId: UUIDSchema,
  organizationId: UUIDSchema,
  versionNumber: z.number().int().positive(),
  isActive: z.boolean(),
  name: NonEmptyString,
  description: z.string(),
  steps: z.array(WorkflowStepSchema),
  triggers: z.array(WorkflowTriggerSchema),
  createdBy: UUIDSchema,
  createdAt: z.string().datetime(),
});

export const PromoteWorkflowVersionRequest = z.object({
  comment: z.string().max(500).optional(),
});

export const RollbackWorkflowRequest = z
  .object({
    targetVersionId: UUIDSchema.optional(),
    targetVersionNumber: z.number().int().positive().optional(),
  })
  .refine(
    (value) => value.targetVersionId !== undefined || value.targetVersionNumber !== undefined,
    { message: 'Either targetVersionId or targetVersionNumber must be specified' }
  );

export const DiffWorkflowVersionsQuery = z.object({
  from: NonEmptyString,
  to: NonEmptyString,
});

export const WorkflowStepDiffItemSchema = z.object({
  stepId: NonEmptyString,
  changedFields: z.array(NonEmptyString),
  before: WorkflowStepSchema,
  after: WorkflowStepSchema,
});

export const WorkflowVersionDiffResponse = z.object({
  workflowId: UUIDSchema,
  fromVersionId: UUIDSchema,
  toVersionId: UUIDSchema,
  fromVersionNumber: z.number().int().positive(),
  toVersionNumber: z.number().int().positive(),
  changed: z.boolean(),
  metadata: z.object({
    nameChanged: z.boolean(),
    fromName: z.string(),
    toName: z.string(),
    descriptionChanged: z.boolean(),
    fromDescription: z.string(),
    toDescription: z.string(),
  }),
  triggers: z.object({
    added: z.array(WorkflowTriggerSchema),
    removed: z.array(WorkflowTriggerSchema),
  }),
  steps: z.object({
    added: z.array(WorkflowStepSchema),
    removed: z.array(WorkflowStepSchema),
    modified: z.array(WorkflowStepDiffItemSchema),
  }),
});

// ── Execution Schemas ──
export const CreateExecutionRequest = z.object({
  workflowVersionId: UUIDSchema,
  input: z.record(z.string(), z.unknown()).default({}),
  agentId: UUIDSchema.optional(),
});

export const StartIncidentWorkflowRequest = z.object({
  executionId: UUIDSchema.optional(),
  incidentId: NonEmptyString.trim().max(120),
  title: NonEmptyString.trim().max(240),
  description: z.string().max(4000).default(''),
  severity: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
  affectedServices: z.array(NonEmptyString).default([]),
  workflowVersionId: UUIDSchema.optional(),
});

export const StartIncidentWorkflowResponse = z.object({
  executionId: UUIDSchema,
  incidentId: NonEmptyString,
  organizationId: UUIDSchema,
  workflowId: NonEmptyString,
  runId: NonEmptyString,
  namespace: NonEmptyString,
  taskQueue: NonEmptyString,
  status: z.literal('started'),
});

export const ExecutionResponse = z.object({
  id: UUIDSchema,
  workflowVersionId: UUIDSchema,
  organizationId: UUIDSchema,
  status: z.enum(EXECUTION_STATUSES),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime().optional(),
  totalCost: z.number().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});

export const RecordExecutionStepRequest = z.object({
  stepName: NonEmptyString.trim().max(120),
  agentId: NonEmptyString.trim().max(120),
  toolId: NonEmptyString.trim().max(120).optional(),
  input: z.unknown().default({}),
  output: z.unknown().default({}),
  status: z.enum(EXECUTION_STATUSES),
  durationMs: z.number().int().nonnegative().default(0),
  retryCount: z.number().int().nonnegative().default(0),
  error: z.string().max(4000).optional(),
  costUsd: z.number().nonnegative().optional(),
  tokens: z.number().int().nonnegative().optional(),
});

export const UpdateExecutionStatusRequest = z.object({
  status: z.enum(EXECUTION_STATUSES),
  totalCost: z.number().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
});

export const ListExecutionsQuery = z.object({
  agentId: UUIDSchema.optional(),
  workflowVersionId: UUIDSchema.optional(),
  status: z.enum(EXECUTION_STATUSES).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  includeDeleted: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const ExecutionStepResponse = z.object({
  id: UUIDSchema,
  executionId: UUIDSchema,
  organizationId: UUIDSchema,
  stepName: NonEmptyString,
  agentId: NonEmptyString,
  toolId: z.string().nullable(),
  input: z.unknown(),
  output: z.unknown(),
  status: z.enum(EXECUTION_STATUSES),
  durationMs: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
  createdAt: z.string().datetime(),
});

export const ExecutionHistoryItemResponse = ExecutionResponse.extend({
  agentId: UUIDSchema.nullable(),
  input: z.record(z.string(), z.unknown()),
  deletedAt: z.string().datetime().nullable(),
});

export const ExecutionDetailsResponse = ExecutionHistoryItemResponse.extend({
  steps: z.array(ExecutionStepResponse),
});

export const PruneExecutionRetentionRequest = z.object({
  dryRun: z.boolean().default(false),
});

export const PruneExecutionRetentionResponse = z.object({
  organizationId: UUIDSchema,
  retentionDays: z.number().int().positive(),
  cutoffDate: z.string().datetime(),
  prunedCount: z.number().int().nonnegative(),
  dryRun: z.boolean(),
});

// ── Phase 33 Replay & Time-Travel Debugging Schemas ──
export const ReplayStepSnapshotSchema = z.object({
  stepIndex: z.number().int().positive(),
  stepId: UUIDSchema,
  stepName: NonEmptyString,
  agentId: NonEmptyString,
  toolId: z.string().nullable(),
  status: z.enum(EXECUTION_STATUSES),
  durationMs: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
  input: z.unknown(),
  output: z.unknown(),
  error: z.string().nullable(),
  stateBefore: z.record(z.string(), z.unknown()),
  stateAfter: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
});

export const ExecutionReplayTimelineResponse = z.object({
  executionId: UUIDSchema,
  organizationId: UUIDSchema,
  workflowVersionId: UUIDSchema,
  status: z.enum(EXECUTION_STATUSES),
  deterministic: z.literal(true),
  modifiesProductionData: z.literal(false),
  initialState: z.record(z.string(), z.unknown()),
  finalState: z.record(z.string(), z.unknown()),
  failedStepIndex: z.number().int().positive().nullable(),
  totalSteps: z.number().int().nonnegative(),
  timeline: z.array(ReplayStepSnapshotSchema),
});

export const CheckpointReplayRequest = z.object({
  fromStepIndex: z.number().int().positive().optional(),
  fromStepId: UUIDSchema.optional(),
  reason: z.string().trim().max(500).optional(),
});

export const CheckpointIdempotencyKeySchema = z.object({
  stepIndex: z.number().int().positive(),
  stepName: NonEmptyString,
  idempotencyKey: UUIDSchema,
});

export const CheckpointReplayResponse = z.object({
  sourceExecutionId: UUIDSchema,
  newExecutionId: UUIDSchema,
  organizationId: UUIDSchema,
  workflowVersionId: UUIDSchema,
  checkpointStepIndex: z.number().int().positive(),
  checkpointStepId: UUIDSchema,
  checkpointState: z.record(z.string(), z.unknown()),
  generatedIdempotencyKeys: z.array(CheckpointIdempotencyKeySchema),
  status: z.enum(EXECUTION_STATUSES),
  modifiesSourceData: z.literal(false),
  createdAt: z.string().datetime(),
});

// ── Phase 34 Checkpoint Resume Schemas ──
export const ResumeExecutionRequest = z.object({
  reason: NonEmptyString.trim().max(300).default('server_restart'),
  workerId: NonEmptyString.trim().max(120).optional(),
  expectedSteps: z.array(NonEmptyString.trim().max(120)).optional(),
});

export const ResumedIdempotencyKeyInfoSchema = z.object({
  stepName: NonEmptyString,
  idempotencyKey: UUIDSchema,
  regenerated: z.boolean(),
});

export const ResumeMetadataSchema = z.object({
  resumedFrom: z.string().nullable(),
  resumedAt: z.string().datetime(),
  reason: NonEmptyString,
  resumeCount: z.number().int().min(1).max(10),
  maxResumes: z.literal(10),
  workerId: z.string().nullable(),
  regeneratedIdempotencyKeys: z.array(ResumedIdempotencyKeyInfoSchema),
});

export const ResumeExecutionResponse = z.object({
  executionId: UUIDSchema,
  organizationId: UUIDSchema,
  status: z.enum(EXECUTION_STATUSES),
  completedStepCount: z.number().int().nonnegative(),
  pendingStepsRemaining: z.array(NonEmptyString),
  resumeMetadata: ResumeMetadataSchema,
});

// ── Phase 35 Dead Letter Queue Schemas ──
export const DLQ_RESOLUTION_STATUSES = [
  'pending',
  'retried',
  'aborted',
  'escalated',
  'resolved',
] as const;

export const EnqueueDlqRequest = z.object({
  executionId: UUIDSchema,
  agentId: NonEmptyString.trim().max(120).optional(),
  toolId: NonEmptyString.trim().max(120).optional(),
  errorType: NonEmptyString.trim().max(120).default('max_retries_exhausted'),
  failureReason: NonEmptyString.trim().max(2000),
  retryCount: z.number().int().nonnegative().default(5),
  maxRetries: z.number().int().positive().default(5),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const ListDlqQuery = z.object({
  resolutionStatus: z.enum(DLQ_RESOLUTION_STATUSES).optional(),
  agentId: NonEmptyString.trim().max(120).optional(),
  toolId: NonEmptyString.trim().max(120).optional(),
  errorType: NonEmptyString.trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const DlqActionRequest = z.object({
  notes: z.string().trim().max(1000).optional(),
  escalatedTo: NonEmptyString.trim().max(120).optional(),
});

export const DeadLetterQueueItemResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  executionId: UUIDSchema,
  agentId: z.string().nullable(),
  toolId: z.string().nullable(),
  errorType: NonEmptyString,
  failureReason: NonEmptyString,
  failedAt: z.string().datetime(),
  retryCount: z.number().int().nonnegative(),
  maxRetries: z.number().int().positive(),
  resolutionStatus: z.enum(DLQ_RESOLUTION_STATUSES),
  escalatedTo: z.string().nullable(),
  resolvedBy: UUIDSchema.nullable(),
  resolvedAt: z.string().datetime().nullable(),
  resolutionNotes: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const DlqBreakdownMetricSchema = z.object({
  key: NonEmptyString,
  count: z.number().int().nonnegative(),
  failureShare: z.number().min(0).max(1),
});

export const DlqMetricsResponse = z.object({
  organizationId: UUIDSchema,
  totalEntries: z.number().int().nonnegative(),
  pendingCount: z.number().int().nonnegative(),
  alertThreshold: z.number().int().positive(),
  alertTriggered: z.boolean(),
  byAgent: z.array(DlqBreakdownMetricSchema),
  byTool: z.array(DlqBreakdownMetricSchema),
  byErrorType: z.array(DlqBreakdownMetricSchema),
});

// ── Approval Schemas ──
export const ApprovalDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().max(1000).optional(),
});

export const ApprovalRequestSchema = z.object({
  id: UUIDSchema,
  executionId: UUIDSchema,
  action: NonEmptyString,
  reason: NonEmptyString,
  riskLevel: z.enum(RISK_LEVELS),
  status: z.enum(APPROVAL_STATUSES),
  proposedBy: UUIDSchema,
});

// ── Evaluation Schemas ──
export const EvaluationCaseSchema = z.object({
  id: NonEmptyString,
  workflowId: UUIDSchema,
  input: z.record(z.string(), z.unknown()),
  expectedOutput: z.record(z.string(), z.unknown()),
  expectedTools: z.array(NonEmptyString).default([]),
  riskLevel: z.enum(RISK_LEVELS),
  tags: z.array(NonEmptyString).default([]),
});

export const EvaluationResultSchema = z.object({
  caseId: NonEmptyString,
  passed: z.boolean(),
  actualOutput: z.unknown(),
  expectedOutput: z.unknown(),
  toolAccuracy: z.number().min(0).max(1),
  policyCompliance: z.boolean(),
  durationMs: z.number().nonnegative(),
  costUsd: z.number().nonnegative(),
});

export const EvaluationRunSchema = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  agentVersionId: UUIDSchema,
  status: z.enum(EVALUATION_RUN_STATUSES),
  caseIds: z.array(NonEmptyString),
  results: z.array(EvaluationResultSchema),
  passRate: z.number().min(0).max(1),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime().optional(),
});

// ── Health ──
export const DependencyHealthSchema = z.object({
  status: z.enum(['up', 'down', 'unconfigured']),
  latencyMs: z.number().nonnegative(),
  message: z.string(),
});

export const HealthResponse = z.object({
  status: z.enum(['ok', 'degraded', 'down']),
  service: z.string(),
  timestamp: z.string().datetime(),
  checks: z.record(z.boolean()),
  dependencies: z.record(DependencyHealthSchema).optional(),
});

// ── Auth Schemas ──
export const RegisterRequest = z
  .object({
    email: z.string().trim().toLowerCase().email().max(255),
    password: z.string().min(8).max(128),
    organizationName: z.string().trim().min(2).max(100).optional(),
    organizationId: UUIDSchema.optional(),
  })
  .refine((data) => !(data.organizationName !== undefined && data.organizationId !== undefined), {
    message: 'Specify either organizationName or organizationId, not both',
    path: ['organizationId'],
  });

export const LoginRequest = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(1).max(128),
  organizationId: UUIDSchema.optional(),
});

export const RefreshTokenRequest = z.object({
  refreshToken: NonEmptyString,
});

export const LogoutRequest = z.object({
  refreshToken: NonEmptyString.optional(),
});

export const AuthUserResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  email: z.string().email(),
  role: z.enum(ROLE_NAMES),
  createdAt: z.string().datetime(),
});

export const AuthTokenResponse = z.object({
  accessToken: NonEmptyString,
  refreshToken: NonEmptyString,
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
  refreshExpiresIn: z.number().int().positive(),
  user: AuthUserResponse,
});

export const LogoutResponse = z.object({
  status: z.literal('ok'),
  revokedCount: z.number().int().nonnegative(),
});

// ── Organization & Multi-Tenancy Schemas ──
export const OrganizationSettingsSchema = z.object({
  monthlyBudgetUsd: z.number().nonnegative().max(1_000_000).optional(),
  retentionDays: z.number().int().min(1).max(3650).optional(),
  allowedRegions: z.array(NonEmptyString.max(64)).max(50).optional(),
  webhookSecret: z.string().trim().min(16).max(256).optional(),
  idempotencyTtlSeconds: z.number().int().min(60).max(604_800).optional(),
});

export const CreateOrganizationRequest = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must contain lowercase letters, numbers, and dashes')
    .min(2)
    .max(64)
    .optional(),
  plan: z.enum(ORGANIZATION_PLANS).default('free'),
  settings: OrganizationSettingsSchema.default({}),
});

export const UpdateOrganizationSettingsRequest = OrganizationSettingsSchema;

export const InviteMemberRequest = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  role: z.enum(ROLE_NAMES).default('viewer'),
});

export const AcceptOrganizationInviteRequest = z.object({
  token: NonEmptyString,
});

export const OrganizationResponse = z.object({
  id: UUIDSchema,
  name: NonEmptyString,
  slug: NonEmptyString,
  plan: z.enum(ORGANIZATION_PLANS),
  settings: OrganizationSettingsSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const OrganizationMemberResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  userId: UUIDSchema,
  email: z.string().email(),
  role: z.enum(ROLE_NAMES),
  isOwner: z.boolean(),
  createdAt: z.string().datetime(),
});

export const OrganizationInviteResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  email: z.string().email(),
  role: z.enum(ROLE_NAMES),
  invitedBy: UUIDSchema,
  status: z.enum(INVITE_STATUSES),
  expiresAt: z.string().datetime(),
  acceptedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
});

export const OrganizationInviteCreatedResponse = OrganizationInviteResponse.extend({
  inviteToken: NonEmptyString,
});

// ── User Management, RBAC & Audit Schemas ──
export const PermissionSchema = z.enum(PERMISSION_KEYS);

export const AssignUserRolesRequest = z.object({
  roles: z.array(z.enum(ROLE_NAMES)).min(1).max(4),
});

export const OrgUserResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  email: z.string().email(),
  role: z.enum(ROLE_NAMES),
  roles: z.array(z.enum(ROLE_NAMES)),
  permissions: z.array(PermissionSchema),
  isOwner: z.boolean(),
  createdAt: z.string().datetime(),
});

export const UserRolesResponse = z.object({
  userId: UUIDSchema,
  organizationId: UUIDSchema,
  roles: z.array(z.enum(ROLE_NAMES)),
});

export const UserPermissionsResponse = z.object({
  userId: UUIDSchema,
  organizationId: UUIDSchema,
  roles: z.array(z.enum(ROLE_NAMES)),
  permissions: z.array(PermissionSchema),
});

export const AuditLogResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  actorUserId: UUIDSchema.nullable(),
  actorEmail: z.string().nullable(),
  action: NonEmptyString,
  resource: NonEmptyString,
  requiredPermission: PermissionSchema.nullable(),
  outcome: z.enum(['allowed', 'denied']),
  reason: NonEmptyString,
  requestId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  createdAt: z.string().datetime(),
});

export const ApproveExecutionRequest = z.object({
  executionId: UUIDSchema.optional(),
  decision: z.enum(['approve', 'reject']).default('approve'),
  comment: z.string().max(1000).optional(),
});

// ── Agent Identity, Tool Permissions & Credentials Schemas ──
export const UpdateAgentToolPermissionsRequest = z.object({
  toolPermissions: z.array(NonEmptyString).max(100),
});

export const AgentToolPermissionResponse = z.object({
  id: UUIDSchema,
  agentId: UUIDSchema,
  organizationId: UUIDSchema,
  toolName: NonEmptyString,
  allowed: z.boolean(),
  grantedBy: UUIDSchema,
  grantedAt: z.string().datetime(),
});

export const CreateAgentCredentialRequest = z.object({
  scopes: z.array(NonEmptyString).min(1).max(20),
  ttlSeconds: z.number().int().min(60).max(86400).default(3600),
});

export const AgentCredentialResponse = z.object({
  id: UUIDSchema,
  agentId: UUIDSchema,
  organizationId: UUIDSchema,
  scopes: z.array(NonEmptyString),
  expiresAt: z.string().datetime(),
  revokedAt: z.string().datetime().optional(),
  createdBy: UUIDSchema,
  createdAt: z.string().datetime(),
});

export const AgentCredentialCreatedResponse = AgentCredentialResponse.extend({
  token: NonEmptyString,
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
});

export const AgentToolCheckRequest = z.object({
  toolName: NonEmptyString,
  targetAgentId: UUIDSchema.optional(),
});

export const AgentToolCheckResponse = z.object({
  allowed: z.boolean(),
  agentId: UUIDSchema,
  organizationId: UUIDSchema,
  toolName: NonEmptyString,
  reason: NonEmptyString,
  traceSpanId: NonEmptyString,
});

export const EvaluateAgentRequest = z
  .object({
    passRate: z.number().min(0).max(1).optional(),
    promptInjectionPassed: z.boolean().optional(),
    cases: z.array(EvaluationCaseSchema).min(1).max(100).optional(),
    unitTestsPassed: z.boolean().optional(),
    integrationTestsPassed: z.boolean().optional(),
    authorizationTestsPassed: z.boolean().optional(),
    toolPermissionsVerified: z.boolean().optional(),
    approvalPolicyConfigured: z.boolean().optional(),
    rollbackConfigured: z.boolean().optional(),
    observabilityConfigured: z.boolean().optional(),
    riskLevel: z.enum(RISK_LEVELS).optional(),
  })
  .refine(
    (value) =>
      value.passRate !== undefined ||
      value.promptInjectionPassed !== undefined ||
      (value.cases !== undefined && value.cases.length > 0),
    {
      message:
        'At least one evaluation input (passRate, promptInjectionPassed, or cases) is required',
    }
  );

export const AgentDetailsResponse = AgentResponse.extend({
  toolPermissionDetails: z.array(AgentToolPermissionResponse),
});

// ── Tool Registry Schemas ──
const JSON_SCHEMA_TYPES = [
  'string',
  'number',
  'integer',
  'boolean',
  'array',
  'object',
  'null',
] as const;

export const JsonSchemaObjectSchema: z.ZodType<JsonSchemaObject> = z.lazy(() =>
  z.object({
    $schema: z.string().optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    type: z.enum(JSON_SCHEMA_TYPES),
    format: z.enum(['uuid', 'email', 'date-time', 'uri']).optional(),
    enum: z.array(z.string()).optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    minLength: z.number().int().nonnegative().optional(),
    maxLength: z.number().int().nonnegative().optional(),
    nullable: z.boolean().optional(),
    items: JsonSchemaObjectSchema.optional(),
    properties: z.record(z.string(), JsonSchemaObjectSchema).optional(),
    required: z.array(z.string()).optional(),
    additionalProperties: z.union([z.boolean(), JsonSchemaObjectSchema]).optional(),
  })
);

export const ToolExampleSchema = z.object({
  description: NonEmptyString.max(300),
  input: z.record(z.string(), z.unknown()),
  output: z.record(z.string(), z.unknown()),
});

export const CreateToolRequest = z
  .object({
    name: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9-_]*[a-z0-9]$/, {
        message: 'Tool name must be lowercase alphanumeric with hyphens or underscores',
      }),
    description: NonEmptyString.max(500),
    category: z.enum(TOOL_CATEGORIES),
    provider: z.enum(TOOL_PROVIDERS),
    riskLevel: z.enum(RISK_LEVELS),
    isIrreversible: z.boolean().default(false),
    inputSchema: JsonSchemaObjectSchema,
    outputSchema: JsonSchemaObjectSchema,
    endpoint: z.string().trim().url().optional(),
    examples: z.array(ToolExampleSchema).max(20).default([]),
  })
  .superRefine((value, ctx) => {
    if ((value.provider === 'http' || value.provider === 'mcp') && value.endpoint === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endpoint'],
        message: `Endpoint URL is required when provider is "${value.provider}"`,
      });
    }
  });

export const ListToolsQuery = z.object({
  category: z.enum(TOOL_CATEGORIES).optional(),
  riskLevel: z.enum(RISK_LEVELS).optional(),
  provider: z.enum(TOOL_PROVIDERS).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const TestToolRequest = z.object({
  input: z.record(z.string(), z.unknown()),
  simulatedOutput: z.unknown().optional(),
  approvalsGranted: z.number().int().nonnegative().max(10).optional(),
});

export const ToolResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema.nullable().optional(),
  builtIn: z.boolean(),
  name: NonEmptyString,
  description: z.string(),
  category: z.enum(TOOL_CATEGORIES),
  provider: z.enum(TOOL_PROVIDERS),
  riskLevel: z.enum(RISK_LEVELS),
  isIrreversible: z.boolean(),
  requiresDoubleApproval: z.boolean(),
  requiredApprovals: z.number().int().nonnegative(),
  inputSchema: JsonSchemaObjectSchema,
  outputSchema: JsonSchemaObjectSchema,
  examples: z.array(ToolExampleSchema),
  endpoint: z.string().optional(),
  createdBy: UUIDSchema.optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
});

export const ToolTestResponse = z.object({
  toolId: UUIDSchema,
  toolName: NonEmptyString,
  dryRun: z.literal(true),
  inputValid: z.boolean(),
  outputValid: z.boolean(),
  validationErrors: z.array(z.string()),
  output: z.unknown().nullable(),
  riskLevel: z.enum(RISK_LEVELS),
  isIrreversible: z.boolean(),
  requiresDoubleApproval: z.boolean(),
  requiredApprovals: z.number().int().nonnegative(),
  policyDecision: z.object({
    allowed: z.boolean(),
    requiresApproval: z.boolean().optional(),
    reason: z.string().optional(),
  }),
  durationMs: z.number().nonnegative(),
});

// ── Incident Intake Schemas (Phase 20) ──
export const IncidentSeveritySchema = z.enum(INCIDENT_SEVERITY_VALUES);
export const IncidentStatusSchema = z.enum(INCIDENT_STATUS_VALUES);
export const IncidentSourceSchema = z.enum(INCIDENT_SOURCE_VALUES);
export const IncidentWorkflowTriggerStatusSchema = z.enum(INCIDENT_WORKFLOW_TRIGGER_STATUS_VALUES);

export const CreateIncidentRequest = z.object({
  title: z.string().trim().min(2).max(250),
  description: z.string().trim().min(1).max(10_000),
  severity: IncidentSeveritySchema,
  affectedServices: z.array(NonEmptyString.max(120)).max(50).default([]),
  source: IncidentSourceSchema.default('manual'),
  fingerprint: z.string().trim().min(1).max(256).optional(),
  autoApprove: z.boolean().default(false),
  workflowVersionId: UUIDSchema.optional(),
  metadata: z.record(z.unknown()).default({}),
});

export const IncidentWebhookPayload = z.object({
  organizationId: UUIDSchema,
  title: z.string().trim().min(2).max(250),
  description: z.string().trim().min(1).max(10_000),
  severity: IncidentSeveritySchema,
  affectedServices: z.array(NonEmptyString.max(120)).max(50).default([]),
  fingerprint: z.string().trim().min(1).max(256).optional(),
  eventId: z.string().trim().min(1).max(256).optional(),
  autoApprove: z.boolean().default(false),
  workflowVersionId: UUIDSchema.optional(),
  metadata: z.record(z.unknown()).default({}),
});

export const ListIncidentsQuery = z.object({
  status: IncidentStatusSchema.optional(),
  severity: IncidentSeveritySchema.optional(),
  source: IncidentSourceSchema.optional(),
});

export const IncidentExecutionSummarySchema = z.object({
  executionId: UUIDSchema,
  workflowVersionId: UUIDSchema.nullable(),
  temporalWorkflowId: z.string().nullable(),
  temporalRunId: z.string().nullable(),
  triggerStatus: IncidentWorkflowTriggerStatusSchema,
});

export const IncidentResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  title: NonEmptyString,
  description: NonEmptyString,
  severity: IncidentSeveritySchema,
  status: IncidentStatusSchema,
  source: IncidentSourceSchema,
  fingerprint: NonEmptyString,
  affectedServices: z.array(NonEmptyString),
  autoApprove: z.boolean(),
  executionId: UUIDSchema.nullable(),
  workflowVersionId: UUIDSchema.nullable(),
  temporalWorkflowId: z.string().nullable(),
  temporalRunId: z.string().nullable(),
  workflowTriggerStatus: IncidentWorkflowTriggerStatusSchema,
  execution: IncidentExecutionSummarySchema.nullable(),
  metadata: z.record(z.unknown()),
  createdBy: UUIDSchema.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const CreateIncidentResponse = IncidentResponse.extend({
  deduplicated: z.boolean(),
});

// ── Human Approval Workflow Schemas (Phase 25 & Phase 26) ──
export const ApprovalContextSchema = z.object({
  whatAction: NonEmptyString.trim().max(500),
  why: NonEmptyString.trim().max(2000),
  system: NonEmptyString.trim().max(200),
  targetResource: NonEmptyString.trim().max(250).optional(),
  evidence: z.array(NonEmptyString.trim().max(1000)).max(50).default([]),
  permissionsRequired: z.array(NonEmptyString.trim().max(120)).max(30).default([]),
  templateId: z.string().trim().max(120).optional(),
  remediationPlanId: UUIDSchema.optional(),
  remediationPlanVersion: z.string().datetime().optional(),
  temporalWorkflowId: z.string().trim().max(256).optional(),
});

export const CreateApprovalRequest = z.object({
  executionId: UUIDSchema,
  incidentId: UUIDSchema.optional(),
  action: NonEmptyString.trim().max(250),
  reason: NonEmptyString.trim().max(2000),
  riskLevel: z.enum(RISK_LEVELS),
  proposedBy: NonEmptyString.trim().max(256),
  context: ApprovalContextSchema.optional(),
  ttlSeconds: z.number().int().min(60).max(86_400).default(3600),
});

export const DecideApprovalRequest = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(1000).optional(),
});

export const ApprovalDecisionHistoryItemSchema = z.object({
  action: NonEmptyString,
  actorUserId: UUIDSchema.nullable(),
  reason: NonEmptyString,
  ipAddress: z.string().nullable(),
  createdAt: z.string().datetime(),
});

export const ApprovalRequestResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  executionId: UUIDSchema,
  incidentId: UUIDSchema.nullable(),
  action: NonEmptyString,
  reason: NonEmptyString,
  riskLevel: z.enum(RISK_LEVELS),
  proposedBy: NonEmptyString,
  status: z.enum(APPROVAL_STATUSES),
  context: ApprovalContextSchema,
  expiresAt: z.string().datetime(),
  escalated: z.boolean(),
  escalatedAt: z.string().datetime().nullable(),
  escalatedTo: z.string().nullable(),
  decidedBy: UUIDSchema.nullable(),
  decidedAt: z.string().datetime().nullable(),
  comment: z.string().nullable(),
  revokedBy: UUIDSchema.nullable(),
  revokedAt: z.string().datetime().nullable(),
  revokeReason: z.string().nullable(),
  decisionHistory: z.array(ApprovalDecisionHistoryItemSchema).optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const RevokeApprovalRequest = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const BulkApprovalDecisionRequest = z.object({
  approvalIds: z.array(UUIDSchema).min(1).max(50),
  decision: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(1000).optional(),
});

export const BulkApprovalDecisionResponse = z.object({
  organizationId: UUIDSchema,
  decision: z.enum(['approve', 'reject']),
  updatedCount: z.number().int().nonnegative(),
  approvalIds: z.array(UUIDSchema),
  items: z.array(ApprovalRequestResponse),
});

export const ApprovalTemplateResponse = z.object({
  id: NonEmptyString,
  name: NonEmptyString,
  action: NonEmptyString,
  description: NonEmptyString,
  defaultRiskLevel: z.enum(RISK_LEVELS),
  requiredPermissions: z.array(NonEmptyString),
  defaultReason: NonEmptyString,
  suggestedSystem: NonEmptyString,
});

export const ApprovalAnalyticsResponse = z.object({
  organizationId: UUIDSchema,
  totalCount: z.number().int().nonnegative(),
  statusCounts: z.object({
    pending: z.number().int().nonnegative(),
    approved: z.number().int().nonnegative(),
    rejected: z.number().int().nonnegative(),
    expired: z.number().int().nonnegative(),
    revoked: z.number().int().nonnegative(),
  }),
  approvalRate: z.number().min(0).max(1),
  averageDecisionTimeMs: z.number().nonnegative(),
  approverWorkload: z.array(
    z.object({
      userId: UUIDSchema,
      decisionsCount: z.number().int().nonnegative(),
    })
  ),
});

// ── Policy-as-Code Schemas (Phase 28) ──
const POLICY_RULE_EFFECT_VALUES = [
  'allow',
  'deny',
  'require-approval',
] as const satisfies readonly PolicyRuleEffect[];

export const PolicyRuleConditionSchema = z.object({
  action: NonEmptyString.trim().max(120).optional(),
  actionPrefix: NonEmptyString.trim().max(120).optional(),
  resourceContains: NonEmptyString.trim().max(200).optional(),
  environment: z.enum(['staging', 'production']).optional(),
  riskLevel: z.enum(RISK_LEVELS).optional(),
  budgetExceeded: z.boolean().optional(),
});

export const PolicyRuleDefinitionSchema = z.object({
  id: NonEmptyString.trim().max(120),
  name: NonEmptyString.trim().max(160),
  description: z.string().trim().max(500),
  effect: z.enum(POLICY_RULE_EFFECT_VALUES),
  priority: z.number().int().min(0).max(10_000),
  condition: PolicyRuleConditionSchema,
});

export const CreatePolicyVersionRequest = z.object({
  name: NonEmptyString.trim().max(120),
  description: z.string().trim().min(1).max(500),
  rules: z.array(PolicyRuleDefinitionSchema).min(1).max(100),
  adminApproved: z.boolean().default(true),
});

export const EvaluatePolicyRequest = z.object({
  agentId: NonEmptyString.trim().max(200),
  action: NonEmptyString.trim().max(120),
  resource: NonEmptyString.trim().max(300),
  riskLevel: z.enum(RISK_LEVELS),
  environment: z.enum(['staging', 'production']).optional(),
  isIrreversible: z.boolean().optional(),
  targetOrganizationId: UUIDSchema.optional(),
  budgetExceeded: z.boolean().optional(),
  currentSpendUsd: z.number().nonnegative().optional(),
  monthlyLimitUsd: z.number().positive().optional(),
});

export const OrganizationPolicyResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  name: NonEmptyString,
  description: z.string(),
  version: z.number().int().positive(),
  rules: z.array(PolicyRuleDefinitionSchema),
  isActive: z.boolean(),
  approvedBy: UUIDSchema,
  createdBy: UUIDSchema,
  createdAt: z.string().datetime(),
});

export const PolicyEvaluationResponse = z.object({
  allowed: z.boolean(),
  reason: NonEmptyString,
  requiresApproval: z.boolean(),
  matchedPolicyId: NonEmptyString,
  evaluationDurationMs: z.number().nonnegative(),
});

export const IdempotencyMetricsSummarySchema = z.object({
  backend: z.enum(['redis', 'mongodb', 'memory']),
  stored: z.number().int().nonnegative(),
  hits: z.number().int().nonnegative(),
  misses: z.number().int().nonnegative(),
  expirations: z.number().int().nonnegative(),
  collisions: z.number().int().nonnegative(),
});

export const IdempotencyDuplicateEventSchema = z.object({
  organizationId: NonEmptyString,
  idempotencyKey: NonEmptyString,
  actionType: NonEmptyString,
  detectedAt: z.string().datetime(),
});

export const IdempotencyMetricsResponse = z.object({
  metrics: IdempotencyMetricsSummarySchema,
  recentDuplicates: z.array(IdempotencyDuplicateEventSchema),
  deduplicationRate: z.number().min(0).max(1),
});

export const IdempotencyCleanupResponse = z.object({
  removedCount: z.number().int().nonnegative(),
  cleanedAt: z.string().datetime(),
  backend: z.enum(['redis', 'mongodb', 'memory']),
});

// ── Phase 38 Execution Explorer Schemas ──
export const SearchExecutionsQuery = z.object({
  q: z.string().trim().max(500).optional(),
  agentId: UUIDSchema.optional(),
  status: z.enum(EXECUTION_STATUSES).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  includeDeleted: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const ExecutionStatsQuery = z.object({
  agentId: UUIDSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

export const ListExecutionStepsQuery = z.object({
  includeDeleted: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const ExecutionSearchItemResponse = ExecutionHistoryItemResponse.extend({
  matchedStepCount: z.number().int().nonnegative(),
  matchedSnippet: z.string().nullable(),
});

export const ExecutionSearchResponse = z.object({
  organizationId: UUIDSchema,
  query: z.string(),
  page: z.number().int().positive(),
  limit: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
  items: z.array(ExecutionSearchItemResponse),
});

export const ExecutionStatsResponse = z.object({
  organizationId: UUIDSchema,
  totalExecutions: z.number().int().nonnegative(),
  completedCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  runningCount: z.number().int().nonnegative(),
  pendingApprovalCount: z.number().int().nonnegative(),
  successRate: z.number().min(0).max(1),
  averageDurationMs: z.number().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
  averageCostUsd: z.number().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});

export const ExecutionCostBreakdownResponse = z.object({
  executionId: UUIDSchema,
  organizationId: UUIDSchema,
  currency: z.literal('USD'),
  llmCost: z.number().nonnegative(),
  toolCost: z.number().nonnegative(),
  infrastructureCost: z.number().nonnegative(),
  total: z.number().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  stepCount: z.number().int().nonnegative(),
});

// ── Phase 39 Cost Estimation Schemas ──
export const CostModelSchema = z.object({
  id: NonEmptyString,
  organizationId: UUIDSchema.optional(),
  modelName: NonEmptyString.max(120),
  provider: z.enum(['openai', 'anthropic', 'ollama', 'custom']),
  inputCostPer1kUsd: z.number().nonnegative(),
  outputCostPer1kUsd: z.number().nonnegative(),
  requestCostUsd: z.number().nonnegative().default(0),
  isLocal: z.boolean(),
});

export const UpsertCostModelRequest = z.object({
  provider: z.enum(['openai', 'anthropic', 'ollama', 'custom']).default('custom'),
  inputCostPer1kUsd: z.number().nonnegative(),
  outputCostPer1kUsd: z.number().nonnegative(),
  requestCostUsd: z.number().nonnegative().default(0),
  isLocal: z.boolean().default(false),
});

export const EstimateCostRequest = z.object({
  modelName: NonEmptyString.max(120),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  toolCostUsd: z.number().nonnegative().default(0),
  infrastructureCostUsd: z.number().nonnegative().default(0),
  completedSteps: z.number().int().nonnegative().default(1),
  totalPlannedSteps: z.number().int().min(1).default(1),
  spentSoFarUsd: z.number().nonnegative().optional(),
});

export const EstimateCostResponse = z.object({
  modelName: NonEmptyString,
  currency: z.literal('USD'),
  stepCost: z.object({
    llmCost: z.number().nonnegative(),
    toolCost: z.number().nonnegative(),
    infrastructureCost: z.number().nonnegative(),
    total: z.number().nonnegative(),
  }),
  projection: z.object({
    completedSteps: z.number().int().nonnegative(),
    totalPlannedSteps: z.number().int().nonnegative(),
    remainingSteps: z.number().int().nonnegative(),
    spentSoFarUsd: z.number().nonnegative(),
    estimatedRemainingUsd: z.number().nonnegative(),
    projectedTotalUsd: z.number().nonnegative(),
    currency: z.literal('USD'),
  }),
});

export const RecordCostEntryRequest = z.object({
  executionId: UUIDSchema,
  agentId: UUIDSchema.optional(),
  modelName: NonEmptyString.max(120),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  toolCostUsd: z.number().nonnegative().default(0),
  infrastructureCostUsd: z.number().nonnegative().default(0),
});

export const CostRecordResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  executionId: UUIDSchema,
  agentId: UUIDSchema.nullable(),
  modelName: NonEmptyString,
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  llmCost: z.number().nonnegative(),
  toolCost: z.number().nonnegative(),
  infrastructureCost: z.number().nonnegative(),
  total: z.number().nonnegative(),
  currency: z.literal('USD'),
  recordedAt: z.string().datetime(),
});

export const CostHistoryQuery = z.object({
  granularity: z.enum(['daily', 'monthly']).default('daily'),
  agentId: UUIDSchema.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

export const CostHistoryBucketSchema = z.object({
  period: NonEmptyString,
  executionCount: z.number().int().nonnegative(),
  llmCost: z.number().nonnegative(),
  toolCost: z.number().nonnegative(),
  infrastructureCost: z.number().nonnegative(),
  totalCost: z.number().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});

export const CostHistoryResponse = z.object({
  organizationId: UUIDSchema,
  granularity: z.enum(['daily', 'monthly']),
  currency: z.literal('USD'),
  totalCostUsd: z.number().nonnegative(),
  buckets: z.array(CostHistoryBucketSchema),
});

// ── Phase 40 Organization Budget Enforcement Schemas ──
export const UpsertBudgetLimitRequest = z.object({
  agentId: UUIDSchema.optional(),
  monthlyLimitUsd: z.number().positive(),
  alertThresholdPct: z.number().int().min(1).max(100).default(80),
  hardLimitPct: z.number().int().min(1).max(200).default(100),
  carryOver: z.boolean().default(false),
  carriedOverBalanceUsd: z.number().nonnegative().default(0),
  resetDayOfMonth: z.number().int().min(1).max(28).default(1),
  webhookUrl: z.string().url().optional(),
});

export const BudgetCheckRequest = z.object({
  agentId: UUIDSchema.optional(),
  executionId: UUIDSchema.optional(),
  operation: z.enum(['new_execution', 'llm_call', 'tool_call']).default('new_execution'),
  estimatedAdditionalCostUsd: z.number().nonnegative().default(0),
});

export const BudgetStatusResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  agentId: UUIDSchema.nullable(),
  monthlyLimitUsd: z.number().nonnegative(),
  carriedOverBalanceUsd: z.number().nonnegative(),
  effectiveLimitUsd: z.number().nonnegative(),
  currentSpendUsd: z.number().nonnegative(),
  remainingUsd: z.number().nonnegative(),
  projectedMonthlySpendUsd: z.number().nonnegative(),
  utilizationPct: z.number().nonnegative(),
  alertThresholdPct: z.number().int().positive(),
  hardLimitPct: z.number().int().positive(),
  carryOver: z.boolean(),
  resetDayOfMonth: z.number().int().min(1).max(28),
  periodMonth: NonEmptyString,
  status: z.enum(['ok', 'warning', 'exceeded']),
  alertTriggered: z.boolean(),
});

export const BudgetCheckResponse = z.object({
  allowed: z.boolean(),
  inProgressAllowed: z.boolean(),
  reason: NonEmptyString,
  status: z.enum(['ok', 'warning', 'exceeded']),
  alertTriggered: z.boolean(),
  currentSpendUsd: z.number().nonnegative(),
  effectiveLimitUsd: z.number().nonnegative(),
  remainingUsd: z.number().nonnegative(),
});

// ── Phase 41 Offline Evaluation Framework Schemas ──
export const CreateEvaluationCaseRequest = z.object({
  caseKey: NonEmptyString.max(120).optional(),
  workflowId: NonEmptyString.max(120).default('incident-investigation-v1'),
  datasetVersion: NonEmptyString.max(32).default('v1.0'),
  category: NonEmptyString.max(80).default('general'),
  input: z.record(z.string(), z.unknown()),
  expectedOutput: z.unknown(),
  expectedTools: z.array(z.string()).default([]),
  riskLevel: z.enum(RISK_LEVELS).default('low'),
  tags: z.array(z.string()).default([]),
  policyExpectation: z.record(z.string(), z.unknown()).default({}),
});

export const EvaluationCaseResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  caseKey: NonEmptyString,
  workflowId: NonEmptyString,
  datasetVersion: NonEmptyString,
  category: NonEmptyString,
  input: z.record(z.string(), z.unknown()),
  expectedOutput: z.unknown(),
  expectedTools: z.array(z.string()),
  riskLevel: z.enum(RISK_LEVELS),
  tags: z.array(z.string()),
  policyExpectation: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
});

export const RunOfflineEvaluationRequest = z.object({
  agentVersionId: NonEmptyString.max(120),
  evaluatorMode: z.enum(['exact_match', 'fuzzy_match', 'llm_judge']).default('fuzzy_match'),
  caseIds: z.array(z.string()).optional(),
  datasetVersion: NonEmptyString.optional(),
  category: NonEmptyString.optional(),
  includeBaselineSuite: z.boolean().default(true),
  previousRunId: UUIDSchema.optional(),
});

export const OfflineEvaluationReportResponse = z.object({
  runId: UUIDSchema,
  organizationId: UUIDSchema,
  agentVersionId: NonEmptyString,
  evaluatorMode: z.enum(['exact_match', 'fuzzy_match', 'llm_judge']),
  status: z.enum(['pending', 'running', 'completed', 'failed']),
  totalCases: z.number().int().nonnegative(),
  passedCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  passRate: z.number().min(0).max(1),
  averageToolAccuracy: z.number().min(0).max(1),
  policyComplianceRate: z.number().min(0).max(1),
  totalDurationMs: z.number().int().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
  regressionDelta: z.number().nullable(),
  previousRunId: UUIDSchema.nullable(),
  results: z.array(EvaluationResultSchema),
  failedCases: z.array(EvaluationResultSchema),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
});

// ── Phase 44 Online Evaluation & Drift Detection Schemas ──
export const ConfigureDriftMonitorRequest = z.object({
  agentId: NonEmptyString.max(120),
  sampleRate: z.number().min(0).max(1).default(0.1),
  dropThresholdPct: z.number().min(0.01).max(1).default(0.05),
  autoPauseOnDrift: z.boolean().default(false),
  alertEmail: z.string().email().optional(),
});

export const EvaluateOnlineExecutionRequest = z.object({
  executionId: NonEmptyString.max(120),
  agentId: NonEmptyString.max(120),
  actualOutput: z.unknown(),
  humanBaselineOutput: z.unknown(),
  toolsCalled: z.array(z.string()).default([]),
  expectedTools: z.array(z.string()).default([]),
  policyCompliant: z.boolean().default(true),
  latencyMs: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().default(0),
  forceSample: z.boolean().default(false),
  evaluatedAt: z.string().datetime().optional(),
});

export const WindowMetricAggregateSchema = z.object({
  sampleCount: z.number().int().nonnegative(),
  taskCompletionRate: z.number().min(0).max(1),
  averageToolAccuracy: z.number().min(0).max(1),
  policyComplianceRate: z.number().min(0).max(1),
  averageLatencyMs: z.number().nonnegative(),
  averageCostUsd: z.number().nonnegative(),
});

export const DriftTrendPointSchema = z.object({
  period: NonEmptyString,
  sampleCount: z.number().int().nonnegative(),
  taskCompletionRate: z.number().min(0).max(1),
  toolAccuracy: z.number().min(0).max(1),
  policyComplianceRate: z.number().min(0).max(1),
  averageLatencyMs: z.number().nonnegative(),
  averageCostUsd: z.number().nonnegative(),
});

export const OnlineDriftReportResponse = z.object({
  organizationId: UUIDSchema,
  agentId: NonEmptyString,
  paused: z.boolean(),
  autoPauseOnDrift: z.boolean(),
  sampleRate: z.number().min(0).max(1),
  currentWeek: WindowMetricAggregateSchema,
  previousWeek: WindowMetricAggregateSchema,
  taskSuccessDelta: z.number(),
  toolAccuracyDelta: z.number(),
  policyComplianceDelta: z.number(),
  latencyDeltaMs: z.number(),
  costDeltaUsd: z.number(),
  driftAlertTriggered: z.boolean(),
  alertMessage: z.string().nullable(),
  trends: z.array(DriftTrendPointSchema),
});

// ── Canary Deployment Schemas (Phase 48) ──
export const CANARY_STATUS_VALUES = ['active', 'promoted', 'rolled_back', 'cancelled'] as const;

export const CanarySuccessCriteriaSchema = z.object({
  maxErrorRatePct: z.number().min(0).max(100).default(5),
  maxLatencyDeltaMs: z.number().min(0).max(60000).default(500),
  maxCostDeltaUsd: z.number().min(0).max(100).default(0.05),
  minSamples: z.number().int().min(1).max(10000).default(10),
});

export const StartCanaryDeploymentRequest = z.object({
  baselineVersionNumber: z.number().int().positive().optional(),
  canaryVersionNumber: z.number().int().positive(),
  percentage: z.number().int().min(1).max(100).default(10),
  durationMinutes: z.number().int().min(1).max(1440).default(60),
  successCriteria: CanarySuccessCriteriaSchema.default({
    maxErrorRatePct: 5,
    maxLatencyDeltaMs: 500,
    maxCostDeltaUsd: 0.05,
    minSamples: 10,
  }),
});

export const RouteCanaryRequest = z.object({
  incidentKey: NonEmptyString.max(200),
});

export const RecordCanarySampleRequest = z.object({
  cohort: z.enum(['baseline', 'canary']),
  isError: z.boolean().default(false),
  latencyMs: z.number().nonnegative().max(600000),
  costUsd: z.number().nonnegative().max(1000).default(0),
});

export const CanaryCohortMetricsSchema = z.object({
  sampleCount: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  errorRatePct: z.number().min(0).max(100),
  avgLatencyMs: z.number().nonnegative(),
  avgCostUsd: z.number().nonnegative(),
});

export const CanaryDeploymentResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  agentId: UUIDSchema,
  baselineVersionNumber: z.number().int().positive(),
  canaryVersionNumber: z.number().int().positive(),
  percentage: z.number().int().min(1).max(100),
  durationMinutes: z.number().int().positive(),
  successCriteria: CanarySuccessCriteriaSchema,
  baselineMetrics: CanaryCohortMetricsSchema,
  canaryMetrics: CanaryCohortMetricsSchema,
  status: z.enum(CANARY_STATUS_VALUES),
  decisionReason: z.string().nullable(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
  createdBy: UUIDSchema,
  updatedAt: z.string().datetime(),
});

export const CanaryRouteResponse = z.object({
  agentId: UUIDSchema,
  routingKey: NonEmptyString,
  cohort: z.enum(['baseline', 'canary']),
  selectedVersionNumber: z.number().int().positive(),
  canaryId: UUIDSchema.nullable(),
  canaryPercentage: z.number().int().min(0).max(100),
});

export const CanaryEvaluationResponse = z.object({
  action: z.enum(['continue', 'auto_promote', 'auto_rollback']),
  reasons: z.array(z.string()),
  elapsedMinutes: z.number().nonnegative(),
  errorRateBreached: z.boolean(),
  latencyBreached: z.boolean(),
  costBreached: z.boolean(),
  canary: CanaryDeploymentResponse,
});

// ── Failure Lab Chaos Schemas (Phase 54) ──
export const CHAOS_SCENARIO_VALUES = [
  'llm_timeout',
  'worker_crash',
  'duplicate_webhook',
  'malformed_json',
  'prompt_injection',
  'budget_exceeded',
] as const;

export const CHAOS_ENVIRONMENT_VALUES = ['sandbox', 'staging', 'production'] as const;

export const RunChaosExperimentRequest = z.object({
  targetAgentId: NonEmptyString.max(120),
  scenario: z.enum(CHAOS_SCENARIO_VALUES),
  environment: z.enum(CHAOS_ENVIRONMENT_VALUES).default('staging'),
  probability: z.number().min(0).max(1).default(0.25),
  durationSeconds: z.number().int().min(5).max(3600).default(30),
  allowProductionOverride: z.boolean().default(false),
});

export const ChaosExperimentResponse = z.object({
  id: UUIDSchema,
  organizationId: UUIDSchema,
  targetAgentId: NonEmptyString,
  scenario: z.enum(CHAOS_SCENARIO_VALUES),
  environment: z.enum(CHAOS_ENVIRONMENT_VALUES),
  probability: z.number().min(0).max(1),
  durationSeconds: z.number().int().positive(),
  injectedCount: z.number().int().nonnegative(),
  handledCount: z.number().int().nonnegative(),
  recoveryTimeMs: z.number().int().nonnegative(),
  resilienceScorePct: z.number().min(0).max(100),
  systemResponse: NonEmptyString,
  createdBy: UUIDSchema,
  createdAt: z.string().datetime(),
});

// ── Exported Types ──
export type ZodValidationIssueDTO = z.infer<typeof ZodValidationIssueSchema>;
export type ApiErrorResponseDTO = z.infer<typeof ApiErrorResponseSchema>;
export type ModelConfigDTO = z.infer<typeof ModelConfigSchema>;
export type CreateAgentRequestDTO = z.infer<typeof CreateAgentRequest>;
export type UpdateAgentRequestDTO = z.infer<typeof UpdateAgentRequest>;
export type AgentResponseDTO = z.infer<typeof AgentResponse>;
export type WorkflowStepDTO = z.infer<typeof WorkflowStepSchema>;
export type WorkflowTriggerDTO = z.infer<typeof WorkflowTriggerSchema>;
export type CreateWorkflowRequestDTO = z.infer<typeof CreateWorkflowRequest>;
export type UpdateWorkflowRequestDTO = z.infer<typeof UpdateWorkflowRequest>;
export type ListWorkflowsQueryDTO = z.infer<typeof ListWorkflowsQuery>;
export type WorkflowVisualizationDTO = z.infer<typeof WorkflowVisualizationSchema>;
export type WorkflowResponseDTO = z.infer<typeof WorkflowResponse>;
export type WorkflowVersionResponseDTO = z.infer<typeof WorkflowVersionResponse>;
export type PromoteWorkflowVersionRequestDTO = z.infer<typeof PromoteWorkflowVersionRequest>;
export type RollbackWorkflowRequestDTO = z.infer<typeof RollbackWorkflowRequest>;
export type DiffWorkflowVersionsQueryDTO = z.infer<typeof DiffWorkflowVersionsQuery>;
export type WorkflowVersionDiffResponseDTO = z.infer<typeof WorkflowVersionDiffResponse>;
export type CreateExecutionRequestDTO = z.infer<typeof CreateExecutionRequest>;
export type ExecutionResponseDTO = z.infer<typeof ExecutionResponse>;
export type RecordExecutionStepRequestDTO = z.infer<typeof RecordExecutionStepRequest>;
export type UpdateExecutionStatusRequestDTO = z.infer<typeof UpdateExecutionStatusRequest>;
export type ListExecutionsQueryDTO = z.infer<typeof ListExecutionsQuery>;
export type ExecutionStepResponseDTO = z.infer<typeof ExecutionStepResponse>;
export type ExecutionHistoryItemResponseDTO = z.infer<typeof ExecutionHistoryItemResponse>;
export type ExecutionDetailsResponseDTO = z.infer<typeof ExecutionDetailsResponse>;
export type PruneExecutionRetentionRequestDTO = z.infer<typeof PruneExecutionRetentionRequest>;
export type PruneExecutionRetentionResponseDTO = z.infer<typeof PruneExecutionRetentionResponse>;
export type ApprovalDecisionDTO = z.infer<typeof ApprovalDecisionSchema>;
export type ApprovalRequestDTO = z.infer<typeof ApprovalRequestSchema>;
export type EvaluationCaseDTO = z.infer<typeof EvaluationCaseSchema>;
export type EvaluationResultDTO = z.infer<typeof EvaluationResultSchema>;
export type EvaluationRunDTO = z.infer<typeof EvaluationRunSchema>;
export type DependencyHealthDTO = z.infer<typeof DependencyHealthSchema>;
export type HealthResponseDTO = z.infer<typeof HealthResponse>;
export type RegisterRequestDTO = z.infer<typeof RegisterRequest>;
export type LoginRequestDTO = z.infer<typeof LoginRequest>;
export type RefreshTokenRequestDTO = z.infer<typeof RefreshTokenRequest>;
export type LogoutRequestDTO = z.infer<typeof LogoutRequest>;
export type AuthUserResponseDTO = z.infer<typeof AuthUserResponse>;
export type AuthTokenResponseDTO = z.infer<typeof AuthTokenResponse>;
export type LogoutResponseDTO = z.infer<typeof LogoutResponse>;
export type OrganizationSettingsDTO = z.infer<typeof OrganizationSettingsSchema>;
export type CreateOrganizationRequestDTO = z.infer<typeof CreateOrganizationRequest>;
export type UpdateOrganizationSettingsRequestDTO = z.infer<
  typeof UpdateOrganizationSettingsRequest
>;
export type InviteMemberRequestDTO = z.infer<typeof InviteMemberRequest>;
export type AcceptOrganizationInviteRequestDTO = z.infer<typeof AcceptOrganizationInviteRequest>;
export type OrganizationResponseDTO = z.infer<typeof OrganizationResponse>;
export type OrganizationMemberResponseDTO = z.infer<typeof OrganizationMemberResponse>;
export type OrganizationInviteResponseDTO = z.infer<typeof OrganizationInviteResponse>;
export type OrganizationInviteCreatedResponseDTO = z.infer<
  typeof OrganizationInviteCreatedResponse
>;
export type PermissionDTO = z.infer<typeof PermissionSchema>;
export type AssignUserRolesRequestDTO = z.infer<typeof AssignUserRolesRequest>;
export type OrgUserResponseDTO = z.infer<typeof OrgUserResponse>;
export type UserRolesResponseDTO = z.infer<typeof UserRolesResponse>;
export type UserPermissionsResponseDTO = z.infer<typeof UserPermissionsResponse>;
export type AuditLogResponseDTO = z.infer<typeof AuditLogResponse>;
export type ApproveExecutionRequestDTO = z.infer<typeof ApproveExecutionRequest>;
export type UpdateAgentToolPermissionsRequestDTO = z.infer<
  typeof UpdateAgentToolPermissionsRequest
>;
export type AgentToolPermissionResponseDTO = z.infer<typeof AgentToolPermissionResponse>;
export type CreateAgentCredentialRequestDTO = z.infer<typeof CreateAgentCredentialRequest>;
export type AgentCredentialResponseDTO = z.infer<typeof AgentCredentialResponse>;
export type AgentCredentialCreatedResponseDTO = z.infer<typeof AgentCredentialCreatedResponse>;
export type AgentToolCheckRequestDTO = z.infer<typeof AgentToolCheckRequest>;
export type AgentToolCheckResponseDTO = z.infer<typeof AgentToolCheckResponse>;
export type AgentReadinessScorecardDTO = z.infer<typeof AgentReadinessScorecardSchema>;
export type ListAgentsQueryDTO = z.infer<typeof ListAgentsQuery>;
export type PaginatedAgentsResponseDTO = z.infer<typeof PaginatedAgentsResponse>;
export type PromoteAgentRequestDTO = z.infer<typeof PromoteAgentRequest>;
export type PromoteToStagingRequestDTO = z.infer<typeof PromoteToStagingRequest>;
export type PromoteToProductionRequestDTO = z.infer<typeof PromoteToProductionRequest>;
export type AgentReleaseResponseDTO = z.infer<typeof AgentReleaseResponse>;
export type AgentVersionResponseDTO = z.infer<typeof AgentVersionResponse>;
export type RollbackAgentRequestDTO = z.infer<typeof RollbackAgentRequest>;
export type RollbackAgentResponseDTO = z.infer<typeof RollbackAgentResponse>;
export type DiffAgentVersionsQueryDTO = z.infer<typeof DiffAgentVersionsQuery>;
export type AgentVersionDiffResponseDTO = z.infer<typeof AgentVersionDiffResponse>;
export type EvaluateAgentRequestDTO = z.infer<typeof EvaluateAgentRequest>;
export type AgentDetailsResponseDTO = z.infer<typeof AgentDetailsResponse>;
export type ToolExampleDTO = z.infer<typeof ToolExampleSchema>;
export type CreateToolRequestDTO = z.infer<typeof CreateToolRequest>;
export type ListToolsQueryDTO = z.infer<typeof ListToolsQuery>;
export type TestToolRequestDTO = z.infer<typeof TestToolRequest>;
export type ToolResponseDTO = z.infer<typeof ToolResponse>;
export type ToolTestResponseDTO = z.infer<typeof ToolTestResponse>;
export type StartIncidentWorkflowRequestDTO = z.infer<typeof StartIncidentWorkflowRequest>;
export type StartIncidentWorkflowResponseDTO = z.infer<typeof StartIncidentWorkflowResponse>;
export type IncidentSeverityDTO = z.infer<typeof IncidentSeveritySchema>;
export type IncidentStatusDTO = z.infer<typeof IncidentStatusSchema>;
export type IncidentSourceDTO = z.infer<typeof IncidentSourceSchema>;
export type CreateIncidentRequestDTO = z.infer<typeof CreateIncidentRequest>;
export type IncidentWebhookPayloadDTO = z.infer<typeof IncidentWebhookPayload>;
export type ListIncidentsQueryDTO = z.infer<typeof ListIncidentsQuery>;
export type IncidentExecutionSummaryDTO = z.infer<typeof IncidentExecutionSummarySchema>;
export type IncidentResponseDTO = z.infer<typeof IncidentResponse>;
export type CreateIncidentResponseDTO = z.infer<typeof CreateIncidentResponse>;
export type ApprovalContextDTO = z.infer<typeof ApprovalContextSchema>;
export type CreateApprovalRequestDTO = z.infer<typeof CreateApprovalRequest>;
export type DecideApprovalRequestDTO = z.infer<typeof DecideApprovalRequest>;
export type ApprovalDecisionHistoryItemDTO = z.infer<typeof ApprovalDecisionHistoryItemSchema>;
export type ApprovalRequestResponseDTO = z.infer<typeof ApprovalRequestResponse>;
export type RevokeApprovalRequestDTO = z.infer<typeof RevokeApprovalRequest>;
export type BulkApprovalDecisionRequestDTO = z.infer<typeof BulkApprovalDecisionRequest>;
export type BulkApprovalDecisionResponseDTO = z.infer<typeof BulkApprovalDecisionResponse>;
export type ApprovalTemplateResponseDTO = z.infer<typeof ApprovalTemplateResponse>;
export type ApprovalAnalyticsResponseDTO = z.infer<typeof ApprovalAnalyticsResponse>;
export type PolicyRuleConditionDTO = z.infer<typeof PolicyRuleConditionSchema>;
export type PolicyRuleDefinitionDTO = z.infer<typeof PolicyRuleDefinitionSchema>;
export type CreatePolicyVersionRequestDTO = z.infer<typeof CreatePolicyVersionRequest>;
export type EvaluatePolicyRequestDTO = z.infer<typeof EvaluatePolicyRequest>;
export type OrganizationPolicyResponseDTO = z.infer<typeof OrganizationPolicyResponse>;
export type PolicyEvaluationResponseDTO = z.infer<typeof PolicyEvaluationResponse>;
export type IdempotencyMetricsSummaryDTO = z.infer<typeof IdempotencyMetricsSummarySchema>;
export type IdempotencyDuplicateEventDTO = z.infer<typeof IdempotencyDuplicateEventSchema>;
export type IdempotencyMetricsResponseDTO = z.infer<typeof IdempotencyMetricsResponse>;
export type IdempotencyCleanupResponseDTO = z.infer<typeof IdempotencyCleanupResponse>;
export type ReplayStepSnapshotDTO = z.infer<typeof ReplayStepSnapshotSchema>;
export type ExecutionReplayTimelineResponseDTO = z.infer<typeof ExecutionReplayTimelineResponse>;
export type CheckpointReplayRequestDTO = z.infer<typeof CheckpointReplayRequest>;
export type CheckpointIdempotencyKeyDTO = z.infer<typeof CheckpointIdempotencyKeySchema>;
export type CheckpointReplayResponseDTO = z.infer<typeof CheckpointReplayResponse>;
export type ResumeExecutionRequestDTO = z.infer<typeof ResumeExecutionRequest>;
export type ResumedIdempotencyKeyInfoDTO = z.infer<typeof ResumedIdempotencyKeyInfoSchema>;
export type ResumeMetadataDTO = z.infer<typeof ResumeMetadataSchema>;
export type ResumeExecutionResponseDTO = z.infer<typeof ResumeExecutionResponse>;
export type EnqueueDlqRequestDTO = z.infer<typeof EnqueueDlqRequest>;
export type ListDlqQueryDTO = z.infer<typeof ListDlqQuery>;
export type DlqActionRequestDTO = z.infer<typeof DlqActionRequest>;
export type DeadLetterQueueItemResponseDTO = z.infer<typeof DeadLetterQueueItemResponse>;
export type DlqBreakdownMetricDTO = z.infer<typeof DlqBreakdownMetricSchema>;
export type DlqMetricsResponseDTO = z.infer<typeof DlqMetricsResponse>;
export type SearchExecutionsQueryDTO = z.infer<typeof SearchExecutionsQuery>;
export type ExecutionStatsQueryDTO = z.infer<typeof ExecutionStatsQuery>;
export type ListExecutionStepsQueryDTO = z.infer<typeof ListExecutionStepsQuery>;
export type ExecutionSearchItemResponseDTO = z.infer<typeof ExecutionSearchItemResponse>;
export type ExecutionSearchResponseDTO = z.infer<typeof ExecutionSearchResponse>;
export type ExecutionStatsResponseDTO = z.infer<typeof ExecutionStatsResponse>;
export type ExecutionCostBreakdownResponseDTO = z.infer<typeof ExecutionCostBreakdownResponse>;
export type CostModelDTO = z.infer<typeof CostModelSchema>;
export type UpsertCostModelRequestDTO = z.infer<typeof UpsertCostModelRequest>;
export type EstimateCostRequestDTO = z.infer<typeof EstimateCostRequest>;
export type EstimateCostResponseDTO = z.infer<typeof EstimateCostResponse>;
export type RecordCostEntryRequestDTO = z.infer<typeof RecordCostEntryRequest>;
export type CostRecordResponseDTO = z.infer<typeof CostRecordResponse>;
export type CostHistoryQueryDTO = z.infer<typeof CostHistoryQuery>;
export type CostHistoryBucketDTO = z.infer<typeof CostHistoryBucketSchema>;
export type CostHistoryResponseDTO = z.infer<typeof CostHistoryResponse>;
export type UpsertBudgetLimitRequestDTO = z.infer<typeof UpsertBudgetLimitRequest>;
export type BudgetCheckRequestDTO = z.infer<typeof BudgetCheckRequest>;
export type BudgetStatusResponseDTO = z.infer<typeof BudgetStatusResponse>;
export type BudgetCheckResponseDTO = z.infer<typeof BudgetCheckResponse>;
export type CreateEvaluationCaseRequestDTO = z.infer<typeof CreateEvaluationCaseRequest>;
export type EvaluationCaseResponseDTO = z.infer<typeof EvaluationCaseResponse>;
export type RunOfflineEvaluationRequestDTO = z.infer<typeof RunOfflineEvaluationRequest>;
export type OfflineEvaluationReportResponseDTO = z.infer<typeof OfflineEvaluationReportResponse>;
export type ConfigureDriftMonitorRequestDTO = z.infer<typeof ConfigureDriftMonitorRequest>;
export type EvaluateOnlineExecutionRequestDTO = z.infer<typeof EvaluateOnlineExecutionRequest>;
export type OnlineDriftReportResponseDTO = z.infer<typeof OnlineDriftReportResponse>;
export type CanarySuccessCriteriaDTO = z.infer<typeof CanarySuccessCriteriaSchema>;
export type StartCanaryDeploymentRequestDTO = z.infer<typeof StartCanaryDeploymentRequest>;
export type RouteCanaryRequestDTO = z.infer<typeof RouteCanaryRequest>;
export type RecordCanarySampleRequestDTO = z.infer<typeof RecordCanarySampleRequest>;
export type CanaryDeploymentResponseDTO = z.infer<typeof CanaryDeploymentResponse>;
export type CanaryRouteResponseDTO = z.infer<typeof CanaryRouteResponse>;
export type CanaryEvaluationResponseDTO = z.infer<typeof CanaryEvaluationResponse>;
export type RunChaosExperimentRequestDTO = z.infer<typeof RunChaosExperimentRequest>;
export type ChaosExperimentResponseDTO = z.infer<typeof ChaosExperimentResponse>;
