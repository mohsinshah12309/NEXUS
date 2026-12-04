/**
 * @nexus/shared - Incident Domain Types
 * Phase 20: Incident Intake API
 */

import type { ExecutionId, OrganizationId, UserId, WorkflowVersionId } from './common';

export const INCIDENT_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

export const INCIDENT_STATUSES = [
  'open',
  'triaging',
  'investigating',
  'resolved',
  'escalated',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const INCIDENT_SOURCES = ['webhook', 'manual'] as const;
export type IncidentSource = (typeof INCIDENT_SOURCES)[number];

export const INCIDENT_WORKFLOW_TRIGGER_STATUSES = [
  'not_requested',
  'triggered',
  'temporal_unavailable',
] as const;
export type IncidentWorkflowTriggerStatus = (typeof INCIDENT_WORKFLOW_TRIGGER_STATUSES)[number];

export interface IncidentExecutionLink {
  readonly executionId: ExecutionId | string;
  readonly workflowVersionId: WorkflowVersionId | string | null;
  readonly temporalWorkflowId: string | null;
  readonly temporalRunId: string | null;
  readonly triggerStatus: IncidentWorkflowTriggerStatus;
}

export interface Incident {
  readonly id: string;
  readonly organizationId: OrganizationId | string;
  readonly title: string;
  readonly description: string;
  readonly severity: IncidentSeverity;
  readonly status: IncidentStatus;
  readonly source: IncidentSource;
  readonly fingerprint: string;
  readonly affectedServices: readonly string[];
  readonly autoApprove: boolean;
  readonly executionId: ExecutionId | string | null;
  readonly workflowVersionId: WorkflowVersionId | string | null;
  readonly temporalWorkflowId: string | null;
  readonly temporalRunId: string | null;
  readonly workflowTriggerStatus: IncidentWorkflowTriggerStatus;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdBy: UserId | string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
