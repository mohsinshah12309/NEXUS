/**
 * @nexus/shared - PostgreSQL Relational Schema (Drizzle ORM)
 * Phase 4: PostgreSQL Setup for Temporal & Relational Data
 *
 * Defines `organizations`, `users`, `roles`, `agent_versions`, and
 * `workflow_versions` with tenant isolation and type-safe Drizzle inference.
 */

import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type {
  AgentEvaluationMetrics,
  AgentReleaseNotes,
  AgentStatus,
  ApprovalContextPayload,
  ApprovalStatus,
  CanaryCohortMetrics,
  CanaryStatus,
  CanarySuccessCriteria,
  ChaosEnvironment,
  ChaosScenario,
  CostModelProvider,
  DlqResolutionStatus,
  EvaluationResult,
  EvaluationRunStatus,
  ExecutionStatus,
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  IncidentWorkflowTriggerStatus,
  InviteStatus,
  JsonSchemaObject,
  ModelConfig,
  OrganizationSettings,
  Permission,
  PolicyRuleDefinition,
  RoleName,
  ToolCategory,
  ToolExample,
  ToolProvider,
  ToolRiskLevel,
  WorkflowStatus,
  WorkflowStepDefinition,
  WorkflowTrigger,
} from '../types/index';

export type AgentEvaluationSummary = AgentEvaluationMetrics;

export interface WorkflowVersionDefinition {
  readonly name: string;
  readonly description: string;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
}

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    plan: text('plan')
      .$type<'free' | 'starter' | 'professional' | 'enterprise'>()
      .notNull()
      .default('free'),
    settings: jsonb('settings').$type<OrganizationSettings>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    slugUniqueIdx: uniqueIndex('idx_pg_org_slug_unique').on(table.slug),
  })
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role')
      .$type<'admin' | 'developer' | 'viewer' | 'approver'>()
      .notNull()
      .default('viewer'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    orgEmailUniqueIdx: uniqueIndex('idx_pg_user_org_email_unique').on(
      table.organizationId,
      table.email
    ),
    orgIdx: index('idx_pg_user_org').on(table.organizationId),
  })
);

export const roles = pgTable(
  'roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    permissions: jsonb('permissions').$type<readonly string[]>().notNull().default([]),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orgRoleUniqueIdx: uniqueIndex('idx_pg_role_org_name_unique').on(
      table.organizationId,
      table.name
    ),
  })
);

export const agentVersions = pgTable(
  'agent_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    status: text('status').$type<AgentStatus>().notNull().default('draft'),
    prompt: text('prompt').notNull(),
    modelConfig: jsonb('model_config').$type<ModelConfig>().notNull(),
    toolPermissions: jsonb('tool_permissions').$type<readonly string[]>().notNull().default([]),
    budgetLimit: numeric('budget_limit', { precision: 12, scale: 4 }).notNull(),
    evaluationSummary: jsonb('evaluation_summary')
      .$type<AgentEvaluationSummary>()
      .notNull()
      .default({}),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    agentVersionUniqueIdx: uniqueIndex('idx_pg_agent_ver_unique').on(
      table.organizationId,
      table.agentId,
      table.versionNumber
    ),
    agentStatusIdx: index('idx_pg_agent_ver_status').on(table.organizationId, table.status),
  })
);

export const workflowVersions = pgTable(
  'workflow_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    workflowId: uuid('workflow_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    definition: jsonb('definition').$type<WorkflowVersionDefinition>().notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    workflowVersionUniqueIdx: uniqueIndex('idx_pg_workflow_ver_unique').on(
      table.organizationId,
      table.workflowId,
      table.versionNumber
    ),
    workflowOrgIdx: index('idx_pg_workflow_ver_org').on(table.organizationId, table.workflowId),
  })
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    tokenFamily: uuid('token_family').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedByTokenId: uuid('replaced_by_token_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenHashUniqueIdx: uniqueIndex('idx_pg_refresh_token_hash_unique').on(table.tokenHash),
    userIdx: index('idx_pg_refresh_token_user').on(table.userId),
    familyIdx: index('idx_pg_refresh_token_family').on(table.tokenFamily),
  })
);

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<RoleName>().notNull().default('viewer'),
    isOwner: boolean('is_owner').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orgUserUniqueIdx: uniqueIndex('idx_pg_org_member_unique').on(
      table.organizationId,
      table.userId
    ),
    userIdx: index('idx_pg_org_member_user').on(table.userId),
  })
);

export const organizationInvites = pgTable(
  'organization_invites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').$type<RoleName>().notNull().default('viewer'),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    tokenHash: text('token_hash').notNull(),
    status: text('status').$type<InviteStatus>().notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenHashUniqueIdx: uniqueIndex('idx_pg_org_invite_token_hash_unique').on(table.tokenHash),
    orgEmailIdx: index('idx_pg_org_invite_org_email').on(table.organizationId, table.email),
    orgStatusIdx: index('idx_pg_org_invite_org_status').on(table.organizationId, table.status),
  })
);

export const permissions = pgTable(
  'permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    key: text('key').$type<Permission>().notNull(),
    description: text('description').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    keyUniqueIdx: uniqueIndex('idx_pg_permission_key_unique').on(table.key),
  })
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    rolePermissionUniqueIdx: uniqueIndex('idx_pg_role_permission_unique').on(
      table.roleId,
      table.permissionId
    ),
    orgRoleIdx: index('idx_pg_role_permission_org_role').on(table.organizationId, table.roleId),
  })
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    assignedBy: uuid('assigned_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    userRoleUniqueIdx: uniqueIndex('idx_pg_user_role_unique').on(
      table.organizationId,
      table.userId,
      table.roleId
    ),
    orgUserIdx: index('idx_pg_user_role_org_user').on(table.organizationId, table.userId),
  })
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email'),
    action: text('action').notNull(),
    resource: text('resource').notNull(),
    requiredPermission: text('required_permission').$type<Permission>(),
    outcome: text('outcome').$type<'allowed' | 'denied'>().notNull(),
    reason: text('reason').notNull(),
    requestId: text('request_id'),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    orgCreatedIdx: index('idx_pg_audit_log_org_created').on(table.organizationId, table.createdAt),
    orgOutcomeIdx: index('idx_pg_audit_log_org_outcome').on(table.organizationId, table.outcome),
  })
);

export const agents = pgTable(
  'agents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    prompt: text('prompt').notNull().default(''),
    status: text('status').$type<AgentStatus>().notNull().default('draft'),
    version: integer('version').notNull().default(1),
    modelConfig: jsonb('model_config').$type<ModelConfig>().notNull(),
    toolPermissions: jsonb('tool_permissions').$type<readonly string[]>().notNull().default([]),
    scopes: jsonb('scopes').$type<readonly string[]>().notNull().default([]),
    budgetLimit: numeric('budget_limit', { precision: 12, scale: 4 }).notNull(),
    evaluationSummary: jsonb('evaluation_summary')
      .$type<AgentEvaluationSummary>()
      .notNull()
      .default({}),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    agentOrgNameUniqueIdx: uniqueIndex('idx_pg_agent_org_name_unique').on(
      table.organizationId,
      table.name
    ),
    agentOrgStatusIdx: index('idx_pg_agent_org_status').on(table.organizationId, table.status),
  })
);

export const agentToolPermissions = pgTable(
  'agent_tool_permissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    toolName: text('tool_name').notNull(),
    allowed: boolean('allowed').notNull().default(true),
    grantedBy: uuid('granted_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    agentToolUniqueIdx: uniqueIndex('idx_pg_agent_tool_unique').on(table.agentId, table.toolName),
    orgAgentIdx: index('idx_pg_agent_tool_org_agent').on(table.organizationId, table.agentId),
  })
);

export const agentCredentials = pgTable(
  'agent_credentials',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    scopes: jsonb('scopes').$type<readonly string[]>().notNull().default([]),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenHashUniqueIdx: uniqueIndex('idx_pg_agent_cred_token_hash_unique').on(table.tokenHash),
    orgAgentIdx: index('idx_pg_agent_cred_org_agent').on(table.organizationId, table.agentId),
  })
);

export const tools = pgTable(
  'tools',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    category: text('category').$type<ToolCategory>().notNull(),
    provider: text('provider').$type<ToolProvider>().notNull(),
    riskLevel: text('risk_level').$type<ToolRiskLevel>().notNull().default('low'),
    isIrreversible: boolean('is_irreversible').notNull().default(false),
    inputSchema: jsonb('input_schema').$type<JsonSchemaObject>().notNull(),
    outputSchema: jsonb('output_schema').$type<JsonSchemaObject>().notNull(),
    examples: jsonb('examples').$type<readonly ToolExample[]>().notNull().default([]),
    endpoint: text('endpoint'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    toolOrgNameUniqueIdx: uniqueIndex('idx_pg_tool_org_name_unique').on(
      table.organizationId,
      table.name
    ),
    toolOrgRiskIdx: index('idx_pg_tool_org_risk').on(table.organizationId, table.riskLevel),
  })
);

export const workflows = pgTable(
  'workflows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').$type<WorkflowStatus>().notNull().default('draft'),
    version: integer('version').notNull().default(1),
    activeVersionId: uuid('active_version_id'),
    steps: jsonb('steps').$type<readonly WorkflowStepDefinition[]>().notNull().default([]),
    triggers: jsonb('triggers').$type<readonly WorkflowTrigger[]>().notNull().default([]),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    workflowOrgNameUniqueIdx: uniqueIndex('idx_pg_workflow_org_name_unique').on(
      table.organizationId,
      table.name
    ),
    workflowOrgStatusIdx: index('idx_pg_workflow_org_status').on(
      table.organizationId,
      table.status
    ),
  })
);

export const incidents = pgTable(
  'incidents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    severity: text('severity').$type<IncidentSeverity>().notNull().default('medium'),
    status: text('status').$type<IncidentStatus>().notNull().default('open'),
    source: text('source').$type<IncidentSource>().notNull().default('manual'),
    fingerprint: text('fingerprint').notNull(),
    affectedServices: jsonb('affected_services').$type<readonly string[]>().notNull().default([]),
    autoApprove: boolean('auto_approve').notNull().default(false),
    executionId: uuid('execution_id'),
    workflowVersionId: uuid('workflow_version_id'),
    temporalWorkflowId: text('temporal_workflow_id'),
    temporalRunId: text('temporal_run_id'),
    workflowTriggerStatus: text('workflow_trigger_status')
      .$type<IncidentWorkflowTriggerStatus>()
      .notNull()
      .default('not_requested'),
    metadata: jsonb('metadata').$type<Readonly<Record<string, unknown>>>().notNull().default({}),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    incidentOrgFingerprintUniqueIdx: uniqueIndex('idx_pg_incident_org_fingerprint_unique').on(
      table.organizationId,
      table.fingerprint
    ),
    incidentOrgStatusIdx: index('idx_pg_incident_org_status').on(
      table.organizationId,
      table.status
    ),
    incidentOrgSeverityIdx: index('idx_pg_incident_org_severity').on(
      table.organizationId,
      table.severity
    ),
  })
);

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    executionId: uuid('execution_id').notNull(),
    incidentId: uuid('incident_id'),
    action: text('action').notNull(),
    reason: text('reason').notNull(),
    riskLevel: text('risk_level').$type<ToolRiskLevel>().notNull(),
    proposedBy: text('proposed_by').notNull(),
    status: text('status').$type<ApprovalStatus>().notNull().default('pending'),
    context: jsonb('context').$type<ApprovalContextPayload>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    escalatedTo: text('escalated_to'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionComment: text('decision_comment'),
    decisionIp: text('decision_ip'),
    revokedBy: uuid('revoked_by'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    approvalOrgStatusIdx: index('idx_pg_approval_org_status').on(
      table.organizationId,
      table.status
    ),
    approvalOrgExpiresIdx: index('idx_pg_approval_org_expires').on(
      table.organizationId,
      table.expiresAt
    ),
    approvalExecutionIdx: index('idx_pg_approval_execution').on(table.executionId),
  })
);

export const organizationPolicies = pgTable(
  'organization_policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull(),
    version: integer('version').notNull().default(1),
    rules: jsonb('rules').$type<readonly PolicyRuleDefinition[]>().notNull(),
    isActive: boolean('is_active').notNull().default(true),
    approvedBy: uuid('approved_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    policyOrgNameVersionUniqueIdx: uniqueIndex('idx_pg_policy_org_name_version_unique').on(
      table.organizationId,
      table.name,
      table.version
    ),
    policyOrgActiveIdx: index('idx_pg_policy_org_active').on(table.organizationId, table.isActive),
  })
);

export const executions = pgTable(
  'executions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    workflowVersionId: uuid('workflow_version_id')
      .notNull()
      .references(() => workflowVersions.id, { onDelete: 'restrict' }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    status: text('status').$type<ExecutionStatus>().notNull().default('pending'),
    input: jsonb('input').$type<Record<string, unknown>>().notNull().default({}),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    totalCost: numeric('total_cost', { precision: 12, scale: 6 }).notNull().default('0'),
    totalTokens: integer('total_tokens').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => ({
    execOrgStartedIdx: index('idx_pg_execution_org_started').on(
      table.organizationId,
      table.startedAt
    ),
    execOrgStatusIdx: index('idx_pg_execution_org_status').on(table.organizationId, table.status),
    execOrgWorkflowVersionIdx: index('idx_pg_execution_org_wf_version').on(
      table.organizationId,
      table.workflowVersionId
    ),
    execOrgAgentIdx: index('idx_pg_execution_org_agent').on(table.organizationId, table.agentId),
  })
);

export const executionSteps = pgTable(
  'execution_steps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    executionId: uuid('execution_id')
      .notNull()
      .references(() => executions.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    stepName: text('step_name').notNull(),
    agentId: text('agent_id').notNull(),
    toolId: text('tool_id'),
    input: jsonb('input').$type<unknown>().notNull().default({}),
    output: jsonb('output').$type<unknown>().notNull().default({}),
    status: text('status').$type<ExecutionStatus>().notNull(),
    durationMs: integer('duration_ms').notNull().default(0),
    retryCount: integer('retry_count').notNull().default(0),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    stepExecCreatedIdx: index('idx_pg_exec_step_exec_created').on(
      table.executionId,
      table.createdAt
    ),
    stepOrgExecIdx: index('idx_pg_exec_step_org_exec').on(table.organizationId, table.executionId),
  })
);

export const deadLetterQueue = pgTable(
  'dead_letter_queue',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    executionId: uuid('execution_id')
      .notNull()
      .references(() => executions.id, { onDelete: 'cascade' }),
    agentId: text('agent_id'),
    toolId: text('tool_id'),
    errorType: text('error_type').notNull().default('max_retries_exhausted'),
    failureReason: text('failure_reason').notNull(),
    failedAt: timestamp('failed_at', { withTimezone: true }).notNull().defaultNow(),
    retryCount: integer('retry_count').notNull().default(0),
    maxRetries: integer('max_retries').notNull().default(5),
    resolutionStatus: text('resolution_status')
      .$type<DlqResolutionStatus>()
      .notNull()
      .default('pending'),
    escalatedTo: text('escalated_to'),
    resolvedBy: uuid('resolved_by'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolutionNotes: text('resolution_notes'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    dlqOrgExecUniqueIdx: uniqueIndex('idx_pg_dlq_org_execution_unique').on(
      table.organizationId,
      table.executionId
    ),
    dlqOrgStatusIdx: index('idx_pg_dlq_org_status').on(
      table.organizationId,
      table.resolutionStatus
    ),
    dlqOrgFailedIdx: index('idx_pg_dlq_org_failed').on(table.organizationId, table.failedAt),
  })
);

export const costModels = pgTable(
  'cost_models',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    modelName: text('model_name').notNull(),
    provider: text('provider').$type<CostModelProvider>().notNull().default('custom'),
    inputCostPer1kUsd: numeric('input_cost_per_1k_usd', { precision: 12, scale: 6 })
      .notNull()
      .default('0'),
    outputCostPer1kUsd: numeric('output_cost_per_1k_usd', { precision: 12, scale: 6 })
      .notNull()
      .default('0'),
    requestCostUsd: numeric('request_cost_usd', { precision: 12, scale: 6 }).notNull().default('0'),
    isLocal: boolean('is_local').notNull().default(false),
    updatedBy: uuid('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    costModelOrgNameUniqueIdx: uniqueIndex('idx_pg_cost_model_org_name_unique').on(
      table.organizationId,
      table.modelName
    ),
  })
);

export const costRecords = pgTable(
  'cost_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    executionId: uuid('execution_id')
      .notNull()
      .references(() => executions.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
    modelName: text('model_name').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    llmCostUsd: numeric('llm_cost_usd', { precision: 12, scale: 4 }).notNull().default('0'),
    toolCostUsd: numeric('tool_cost_usd', { precision: 12, scale: 4 }).notNull().default('0'),
    infrastructureCostUsd: numeric('infrastructure_cost_usd', { precision: 12, scale: 4 })
      .notNull()
      .default('0'),
    totalCostUsd: numeric('total_cost_usd', { precision: 12, scale: 4 }).notNull().default('0'),
    currency: text('currency').notNull().default('USD'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    costRecordOrgExecIdx: index('idx_pg_cost_records_org_exec').on(
      table.organizationId,
      table.executionId
    ),
    costRecordOrgTimeIdx: index('idx_pg_cost_records_org_recorded').on(
      table.organizationId,
      table.recordedAt
    ),
  })
);

export const budgetLimits = pgTable(
  'budget_limits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    scopeKey: text('scope_key').notNull(),
    monthlyLimitUsd: numeric('monthly_limit_usd', { precision: 12, scale: 4 }).notNull(),
    alertThresholdPct: integer('alert_threshold_pct').notNull().default(80),
    hardLimitPct: integer('hard_limit_pct').notNull().default(100),
    carryOver: boolean('carry_over').notNull().default(false),
    carriedOverBalanceUsd: numeric('carried_over_balance_usd', { precision: 12, scale: 4 })
      .notNull()
      .default('0'),
    resetDayOfMonth: integer('reset_day_of_month').notNull().default(1),
    lastAlertSentPeriod: text('last_alert_sent_period'),
    webhookUrl: text('webhook_url'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    budgetOrgScopeUniqueIdx: uniqueIndex('idx_pg_budget_org_scope_unique').on(
      table.organizationId,
      table.scopeKey
    ),
    budgetOrgAgentIdx: index('idx_pg_budget_org_agent').on(table.organizationId, table.agentId),
  })
);

export const evaluationCases = pgTable(
  'evaluation_cases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseKey: text('case_key').notNull(),
    workflowId: text('workflow_id').notNull(),
    datasetVersion: text('dataset_version').notNull().default('v1.0'),
    category: text('category').notNull().default('general'),
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    expectedOutput: jsonb('expected_output').$type<unknown>().notNull(),
    expectedTools: jsonb('expected_tools').$type<string[]>().notNull().default([]),
    riskLevel: text('risk_level').$type<ToolRiskLevel>().notNull().default('low'),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    policyExpectation: jsonb('policy_expectation')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    evalCaseOrgKeyUniqueIdx: uniqueIndex('idx_pg_eval_cases_org_key_unique').on(
      table.organizationId,
      table.caseKey,
      table.datasetVersion
    ),
    evalCaseCategoryIdx: index('idx_pg_eval_cases_org_category').on(
      table.organizationId,
      table.category
    ),
  })
);

export const evaluationRuns = pgTable(
  'evaluation_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentVersionId: text('agent_version_id').notNull(),
    evaluatorMode: text('evaluator_mode').notNull().default('fuzzy_match'),
    status: text('status').$type<EvaluationRunStatus>().notNull().default('completed'),
    caseIds: jsonb('case_ids').$type<string[]>().notNull().default([]),
    results: jsonb('results').$type<EvaluationResult[]>().notNull().default([]),
    passRate: numeric('pass_rate', { precision: 5, scale: 4 }).notNull().default('0'),
    previousRunId: uuid('previous_run_id'),
    regressionDelta: numeric('regression_delta', { precision: 6, scale: 4 }),
    totalDurationMs: integer('total_duration_ms').notNull().default(0),
    totalCostUsd: numeric('total_cost_usd', { precision: 12, scale: 4 }).notNull().default('0'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
  },
  (table) => ({
    evalRunOrgVersionIdx: index('idx_pg_eval_runs_org_version').on(
      table.organizationId,
      table.agentVersionId
    ),
    evalRunOrgStartedIdx: index('idx_pg_eval_runs_org_started').on(
      table.organizationId,
      table.startedAt
    ),
  })
);

export const onlineEvaluations = pgTable(
  'online_evaluations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    executionId: text('execution_id').notNull(),
    agentId: text('agent_id').notNull(),
    taskCompleted: boolean('task_completed').notNull().default(false),
    toolAccuracy: numeric('tool_accuracy', { precision: 5, scale: 4 }).notNull().default('1'),
    policyCompliant: boolean('policy_compliant').notNull().default(true),
    latencyMs: integer('latency_ms').notNull().default(0),
    costUsd: numeric('cost_usd', { precision: 12, scale: 4 }).notNull().default('0'),
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    onlineEvalOrgAgentTimeIdx: index('idx_pg_online_eval_org_agent_time').on(
      table.organizationId,
      table.agentId,
      table.evaluatedAt
    ),
  })
);

export const onlineDriftConfigs = pgTable(
  'online_drift_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: text('agent_id').notNull(),
    sampleRate: numeric('sample_rate', { precision: 4, scale: 3 }).notNull().default('0.100'),
    dropThresholdPct: numeric('drop_threshold_pct', { precision: 4, scale: 3 })
      .notNull()
      .default('0.050'),
    autoPauseOnDrift: boolean('auto_pause_on_drift').notNull().default(false),
    paused: boolean('paused').notNull().default(false),
    alertEmail: text('alert_email'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    driftConfigOrgAgentUniqueIdx: uniqueIndex('idx_pg_drift_config_org_agent_unique').on(
      table.organizationId,
      table.agentId
    ),
  })
);

export const agentReleases = pgTable(
  'agent_releases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status').$type<AgentStatus>().notNull(),
    toStatus: text('to_status').$type<AgentStatus>().notNull(),
    versionNumber: integer('version_number').notNull(),
    previousVersionNumber: integer('previous_version_number'),
    canaryPercentage: integer('canary_percentage').notNull().default(0),
    canaryDurationMinutes: integer('canary_duration_minutes').notNull().default(60),
    releaseNotes: jsonb('release_notes').$type<AgentReleaseNotes>().notNull(),
    reason: text('reason').notNull(),
    promotedBy: uuid('promoted_by').notNull(),
    approvedBy: uuid('approved_by'),
    isRollback: boolean('is_rollback').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    agentReleaseOrgAgentIdx: index('idx_pg_agent_releases_org_agent').on(
      table.organizationId,
      table.agentId,
      table.createdAt
    ),
  })
);

export const canaryDeployments = pgTable(
  'canary_deployments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    baselineVersionNumber: integer('baseline_version_number').notNull(),
    canaryVersionNumber: integer('canary_version_number').notNull(),
    percentage: integer('percentage').notNull().default(10),
    durationMinutes: integer('duration_minutes').notNull().default(60),
    successCriteria: jsonb('success_criteria').$type<CanarySuccessCriteria>().notNull(),
    baselineMetrics: jsonb('baseline_metrics').$type<CanaryCohortMetrics>().notNull(),
    canaryMetrics: jsonb('canary_metrics').$type<CanaryCohortMetrics>().notNull(),
    status: text('status').$type<CanaryStatus>().notNull().default('active'),
    decisionReason: text('decision_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdBy: uuid('created_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    canaryOrgAgentStatusIdx: index('idx_pg_canary_deployments_org_agent_status').on(
      table.organizationId,
      table.agentId,
      table.status,
      table.startedAt
    ),
  })
);

export const chaosExperiments = pgTable(
  'chaos_experiments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    targetAgentId: text('target_agent_id').notNull(),
    scenario: text('scenario').$type<ChaosScenario>().notNull(),
    environment: text('environment').$type<ChaosEnvironment>().notNull().default('staging'),
    probability: numeric('probability', { precision: 4, scale: 3 }).notNull().default('0.250'),
    durationSeconds: integer('duration_seconds').notNull().default(30),
    injectedCount: integer('injected_count').notNull().default(0),
    handledCount: integer('handled_count').notNull().default(0),
    recoveryTimeMs: integer('recovery_time_ms').notNull().default(0),
    resilienceScorePct: numeric('resilience_score_pct', { precision: 5, scale: 2 })
      .notNull()
      .default('100'),
    systemResponse: text('system_response').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    chaosOrgTimeIdx: index('idx_pg_chaos_experiments_org_time').on(
      table.organizationId,
      table.createdAt
    ),
  })
);

export const relationalSchema = {
  organizations,
  users,
  roles,
  agentVersions,
  workflowVersions,
  refreshTokens,
  organizationMembers,
  organizationInvites,
  permissions,
  rolePermissions,
  userRoles,
  auditLogs,
  agents,
  agentToolPermissions,
  agentCredentials,
  tools,
  workflows,
  incidents,
  approvalRequests,
  organizationPolicies,
  executions,
  executionSteps,
  deadLetterQueue,
  costModels,
  costRecords,
  budgetLimits,
  evaluationCases,
  evaluationRuns,
  onlineEvaluations,
  onlineDriftConfigs,
  agentReleases,
  canaryDeployments,
  chaosExperiments,
} as const;

export type OrganizationRow = typeof organizations.$inferSelect;
export type NewOrganizationRow = typeof organizations.$inferInsert;

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

export type RoleRow = typeof roles.$inferSelect;
export type NewRoleRow = typeof roles.$inferInsert;

export type AgentVersionRow = typeof agentVersions.$inferSelect;
export type NewAgentVersionRow = typeof agentVersions.$inferInsert;

export type WorkflowVersionRow = typeof workflowVersions.$inferSelect;
export type NewWorkflowVersionRow = typeof workflowVersions.$inferInsert;

export type RefreshTokenRow = typeof refreshTokens.$inferSelect;
export type NewRefreshTokenRow = typeof refreshTokens.$inferInsert;

export type OrganizationMemberRow = typeof organizationMembers.$inferSelect;
export type NewOrganizationMemberRow = typeof organizationMembers.$inferInsert;

export type OrganizationInviteRow = typeof organizationInvites.$inferSelect;
export type NewOrganizationInviteRow = typeof organizationInvites.$inferInsert;

export type PermissionRow = typeof permissions.$inferSelect;
export type NewPermissionRow = typeof permissions.$inferInsert;

export type RolePermissionRow = typeof rolePermissions.$inferSelect;
export type NewRolePermissionRow = typeof rolePermissions.$inferInsert;

export type UserRoleRow = typeof userRoles.$inferSelect;
export type NewUserRoleRow = typeof userRoles.$inferInsert;

export type AuditLogRow = typeof auditLogs.$inferSelect;
export type NewAuditLogRow = typeof auditLogs.$inferInsert;

export type AgentRow = typeof agents.$inferSelect;
export type NewAgentRow = typeof agents.$inferInsert;

export type AgentToolPermissionRow = typeof agentToolPermissions.$inferSelect;
export type NewAgentToolPermissionRow = typeof agentToolPermissions.$inferInsert;

export type AgentCredentialRow = typeof agentCredentials.$inferSelect;
export type NewAgentCredentialRow = typeof agentCredentials.$inferInsert;

export type ToolRow = typeof tools.$inferSelect;
export type NewToolRow = typeof tools.$inferInsert;

export type WorkflowRow = typeof workflows.$inferSelect;
export type NewWorkflowRow = typeof workflows.$inferInsert;

export type IncidentRow = typeof incidents.$inferSelect;
export type NewIncidentRow = typeof incidents.$inferInsert;

export type ApprovalRequestRow = typeof approvalRequests.$inferSelect;
export type NewApprovalRequestRow = typeof approvalRequests.$inferInsert;

export type OrganizationPolicyRow = typeof organizationPolicies.$inferSelect;
export type NewOrganizationPolicyRow = typeof organizationPolicies.$inferInsert;

export type ExecutionRow = typeof executions.$inferSelect;
export type NewExecutionRow = typeof executions.$inferInsert;

export type ExecutionStepRow = typeof executionSteps.$inferSelect;
export type NewExecutionStepRow = typeof executionSteps.$inferInsert;

export type DeadLetterQueueRow = typeof deadLetterQueue.$inferSelect;
export type NewDeadLetterQueueRow = typeof deadLetterQueue.$inferInsert;

export type CostModelRow = typeof costModels.$inferSelect;
export type NewCostModelRow = typeof costModels.$inferInsert;

export type CostRecordRow = typeof costRecords.$inferSelect;
export type NewCostRecordRow = typeof costRecords.$inferInsert;

export type BudgetLimitRow = typeof budgetLimits.$inferSelect;
export type NewBudgetLimitRow = typeof budgetLimits.$inferInsert;

export type EvaluationCaseRow = typeof evaluationCases.$inferSelect;
export type NewEvaluationCaseRow = typeof evaluationCases.$inferInsert;

export type EvaluationRunRow = typeof evaluationRuns.$inferSelect;
export type NewEvaluationRunRow = typeof evaluationRuns.$inferInsert;

export type OnlineEvaluationRow = typeof onlineEvaluations.$inferSelect;
export type NewOnlineEvaluationRow = typeof onlineEvaluations.$inferInsert;

export type OnlineDriftConfigRow = typeof onlineDriftConfigs.$inferSelect;
export type NewOnlineDriftConfigRow = typeof onlineDriftConfigs.$inferInsert;

export type AgentReleaseRow = typeof agentReleases.$inferSelect;
export type NewAgentReleaseRow = typeof agentReleases.$inferInsert;

export type CanaryDeploymentRow = typeof canaryDeployments.$inferSelect;
export type NewCanaryDeploymentRow = typeof canaryDeployments.$inferInsert;

export type ChaosExperimentRow = typeof chaosExperiments.$inferSelect;
export type NewChaosExperimentRow = typeof chaosExperiments.$inferInsert;
