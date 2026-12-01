/**
 * @nexus/shared - Workflow & Versioning Domain Types
 * Phase 6: Shared TypeScript Types Package
 */

import type {
  AgentId,
  OrganizationId,
  ToolId,
  TransitionResult,
  UserId,
  WorkflowId,
  WorkflowVersionId,
} from './common';

export type WorkflowStatus = 'draft' | 'active' | 'archived';

export interface RetryPolicy {
  readonly maximumAttempts: number;
  readonly initialInterval: string;
  readonly backoffCoefficient: number;
}

export interface WorkflowStepDefinition {
  readonly stepId: string;
  readonly agentId: AgentId;
  readonly toolId?: ToolId;
  readonly inputMapping: Readonly<Record<string, string>>;
  readonly outputMapping: Readonly<Record<string, string>>;
  readonly dependsOn: readonly string[];
  readonly retryPolicy: RetryPolicy;
  readonly timeout: string;
  readonly compensationAction?: string;
}

export interface WorkflowTrigger {
  readonly type: 'webhook' | 'schedule' | 'manual';
  readonly config: Readonly<Record<string, string>>;
}

export interface Workflow {
  readonly id: WorkflowId;
  readonly organizationId: OrganizationId;
  readonly name: string;
  readonly description: string;
  readonly status: WorkflowStatus;
  readonly version: number;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WorkflowVersion {
  readonly id: WorkflowVersionId;
  readonly workflowId: WorkflowId;
  readonly organizationId: OrganizationId;
  readonly versionNumber: number;
  readonly name: string;
  readonly description: string;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
  readonly createdBy: UserId;
  readonly createdAt: Date;
}

export type WorkflowLifecycleState =
  | { readonly status: 'draft'; readonly editable: true }
  | { readonly status: 'active'; readonly editable: false; readonly activatedAt: Date }
  | { readonly status: 'archived'; readonly editable: false; readonly archivedAt: Date };

const VALID_WORKFLOW_TRANSITIONS: Readonly<Record<WorkflowStatus, readonly WorkflowStatus[]>> = {
  draft: ['active', 'archived'],
  active: ['archived'],
  archived: ['draft'],
};

export function canTransitionWorkflowStatus(from: WorkflowStatus, to: WorkflowStatus): boolean {
  return VALID_WORKFLOW_TRANSITIONS[from].includes(to);
}

export function transitionWorkflowStatus(
  current: WorkflowLifecycleState,
  target: WorkflowStatus,
  timestamp: Date
): TransitionResult<WorkflowLifecycleState> {
  if (!canTransitionWorkflowStatus(current.status, target)) {
    return {
      ok: false,
      reason: `Invalid workflow status transition from "${current.status}" to "${target}".`,
    };
  }

  if (target === 'draft') {
    return { ok: true, state: { status: 'draft', editable: true } };
  }

  if (target === 'active') {
    return { ok: true, state: { status: 'active', editable: false, activatedAt: timestamp } };
  }

  return { ok: true, state: { status: 'archived', editable: false, archivedAt: timestamp } };
}
