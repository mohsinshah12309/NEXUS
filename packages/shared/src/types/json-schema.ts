/**
 * @nexus/shared - JSON Schema-Compatible OpenAPI Domain Schemas
 * Phase 6: Shared TypeScript Types Package
 */

import type { JsonSchemaObject } from './common';

export const OrganizationJsonSchema: JsonSchemaObject = {
  title: 'Organization',
  type: 'object',
  required: ['id', 'name', 'slug', 'plan', 'createdAt', 'updatedAt'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string', minLength: 1 },
    slug: { type: 'string', minLength: 1 },
    plan: { type: 'string', enum: ['free', 'starter', 'professional', 'enterprise'] },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

export const UserJsonSchema: JsonSchemaObject = {
  title: 'User',
  type: 'object',
  required: ['id', 'organizationId', 'email', 'role', 'createdAt'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid' },
    organizationId: { type: 'string', format: 'uuid' },
    email: { type: 'string', format: 'email' },
    role: { type: 'string', enum: ['admin', 'developer', 'viewer', 'approver'] },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    deletedAt: { type: 'string', format: 'date-time', nullable: true },
  },
};

export const AgentJsonSchema: JsonSchemaObject = {
  title: 'Agent',
  type: 'object',
  required: [
    'id',
    'organizationId',
    'name',
    'description',
    'status',
    'version',
    'modelConfig',
    'toolPermissions',
    'budgetLimit',
    'createdBy',
    'createdAt',
    'updatedAt',
  ],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid' },
    organizationId: { type: 'string', format: 'uuid' },
    name: { type: 'string', minLength: 1 },
    description: { type: 'string', maxLength: 500 },
    status: { type: 'string', enum: ['draft', 'staging', 'production'] },
    version: { type: 'integer', minimum: 1 },
    modelConfig: {
      type: 'object',
      required: ['provider', 'model', 'temperature', 'maxTokens'],
      properties: {
        provider: { type: 'string', enum: ['ollama', 'groq', 'openai', 'openrouter'] },
        model: { type: 'string', minLength: 1 },
        temperature: { type: 'number', minimum: 0, maximum: 2 },
        maxTokens: { type: 'integer', minimum: 1, maximum: 128000 },
      },
    },
    toolPermissions: { type: 'array', items: { type: 'string' } },
    budgetLimit: { type: 'number', minimum: 0 },
    createdBy: { type: 'string', format: 'uuid' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
};

export const ExecutionJsonSchema: JsonSchemaObject = {
  title: 'Execution',
  type: 'object',
  required: [
    'id',
    'workflowVersionId',
    'organizationId',
    'status',
    'startedAt',
    'totalCost',
    'totalTokens',
  ],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid' },
    workflowVersionId: { type: 'string', format: 'uuid' },
    organizationId: { type: 'string', format: 'uuid' },
    status: { type: 'string', enum: ['pending', 'running', 'completed', 'failed', 'cancelled'] },
    startedAt: { type: 'string', format: 'date-time' },
    completedAt: { type: 'string', format: 'date-time' },
    totalCost: { type: 'number', minimum: 0 },
    totalTokens: { type: 'integer', minimum: 0 },
  },
};

export const ApprovalRequestJsonSchema: JsonSchemaObject = {
  title: 'ApprovalRequest',
  type: 'object',
  required: ['id', 'executionId', 'action', 'reason', 'riskLevel', 'status', 'proposedBy'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', format: 'uuid' },
    executionId: { type: 'string', format: 'uuid' },
    action: { type: 'string', minLength: 1 },
    reason: { type: 'string', minLength: 1 },
    riskLevel: { type: 'string', enum: ['low', 'medium', 'high'] },
    status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'expired'] },
    proposedBy: { type: 'string', format: 'uuid' },
    decidedBy: { type: 'string', format: 'uuid' },
    decidedAt: { type: 'string', format: 'date-time' },
    comment: { type: 'string' },
  },
};

export const CostRecordJsonSchema: JsonSchemaObject = {
  title: 'CostRecord',
  type: 'object',
  required: ['executionId', 'llmCost', 'toolCost', 'infrastructureCost', 'total', 'currency'],
  additionalProperties: false,
  properties: {
    executionId: { type: 'string', format: 'uuid' },
    organizationId: { type: 'string', format: 'uuid' },
    llmCost: { type: 'number', minimum: 0 },
    toolCost: { type: 'number', minimum: 0 },
    infrastructureCost: { type: 'number', minimum: 0 },
    total: { type: 'number', minimum: 0 },
    currency: { type: 'string', enum: ['USD'] },
  },
};

export const NEXUS_DOMAIN_JSON_SCHEMAS: Readonly<Record<string, JsonSchemaObject>> = {
  Organization: OrganizationJsonSchema,
  User: UserJsonSchema,
  Agent: AgentJsonSchema,
  Execution: ExecutionJsonSchema,
  ApprovalRequest: ApprovalRequestJsonSchema,
  CostRecord: CostRecordJsonSchema,
};
