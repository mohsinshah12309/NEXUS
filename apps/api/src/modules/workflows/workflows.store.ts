/**
 * @nexus/api - Workflows Persistence Abstraction
 * Phase 16 & Phase 17: Tenant-scoped workflow definitions and immutable versions
 */

import type { WorkflowStatus, WorkflowStepDefinition, WorkflowTrigger } from '@nexus/shared';

export interface WorkflowRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly status: WorkflowStatus;
  readonly version: number;
  readonly activeVersionId: string | null;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export interface WorkflowVersionRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly workflowId: string;
  readonly versionNumber: number;
  readonly name: string;
  readonly description: string;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
  readonly createdBy: string;
  readonly createdAt: Date;
}

export interface CreateWorkflowRecordInput {
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
  readonly createdBy: string;
}

export interface CreateWorkflowVersionInput {
  readonly organizationId: string;
  readonly workflowId: string;
  readonly name: string;
  readonly description: string;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
  readonly createdBy: string;
  readonly nextStatus?: WorkflowStatus | undefined;
}

export interface ListWorkflowsFilter {
  readonly status?: WorkflowStatus | undefined;
  readonly search?: string | undefined;
}

export abstract class WorkflowsStore {
  abstract createWorkflowScoped(input: CreateWorkflowRecordInput): Promise<WorkflowRecord>;

  abstract listWorkflowsScoped(
    organizationId: string,
    filter?: ListWorkflowsFilter
  ): Promise<readonly WorkflowRecord[]>;

  abstract findWorkflowByIdScoped(
    organizationId: string,
    workflowId: string
  ): Promise<WorkflowRecord | undefined>;

  abstract createWorkflowVersionScoped(
    input: CreateWorkflowVersionInput
  ): Promise<WorkflowRecord | undefined>;

  abstract listWorkflowVersionsScoped(
    organizationId: string,
    workflowId: string
  ): Promise<readonly WorkflowVersionRecord[]>;

  abstract findWorkflowVersionByIdOrNumberScoped(
    organizationId: string,
    workflowId: string,
    idOrNumber: string
  ): Promise<WorkflowVersionRecord | undefined>;

  abstract findWorkflowVersionGlobalScoped(
    organizationId: string,
    workflowVersionId: string
  ): Promise<WorkflowVersionRecord | undefined>;
}
