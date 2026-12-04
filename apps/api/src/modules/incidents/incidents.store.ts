/**
 * @nexus/api - Incidents Persistence Abstraction & Fingerprint Utilities
 * Phase 20: Incident Intake API
 */

import crypto from 'node:crypto';

import type {
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  IncidentWorkflowTriggerStatus,
} from '@nexus/shared';

export interface IncidentRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly title: string;
  readonly description: string;
  readonly severity: IncidentSeverity;
  readonly status: IncidentStatus;
  readonly source: IncidentSource;
  readonly fingerprint: string;
  readonly affectedServices: readonly string[];
  readonly autoApprove: boolean;
  readonly executionId: string | null;
  readonly workflowVersionId: string | null;
  readonly temporalWorkflowId: string | null;
  readonly temporalRunId: string | null;
  readonly workflowTriggerStatus: IncidentWorkflowTriggerStatus;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdBy: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CreateIncidentRecordInput {
  readonly organizationId: string;
  readonly title: string;
  readonly description: string;
  readonly severity: IncidentSeverity;
  readonly source: IncidentSource;
  readonly fingerprint: string;
  readonly affectedServices: readonly string[];
  readonly autoApprove: boolean;
  readonly workflowVersionId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdBy: string | null;
}

export interface UpdateIncidentWorkflowLinkInput {
  readonly organizationId: string;
  readonly incidentId: string;
  readonly executionId: string;
  readonly workflowVersionId: string | null;
  readonly temporalWorkflowId: string | null;
  readonly temporalRunId: string | null;
  readonly workflowTriggerStatus: IncidentWorkflowTriggerStatus;
  readonly status: IncidentStatus;
}

export interface ListIncidentsFilter {
  readonly status?: IncidentStatus | undefined;
  readonly severity?: IncidentSeverity | undefined;
  readonly source?: IncidentSource | undefined;
}

export interface FindOrCreateIncidentResult {
  readonly incident: IncidentRecord;
  readonly deduplicated: boolean;
}

/**
 * Compute a deterministic SHA-256 deduplication fingerprint when an explicit fingerprint
 * or upstream webhook eventId is not provided.
 */
export function computeIncidentFingerprint(input: {
  readonly fingerprint?: string | undefined;
  readonly eventId?: string | undefined;
  readonly title: string;
  readonly severity: IncidentSeverity;
  readonly affectedServices: readonly string[];
}): string {
  const explicit = input.fingerprint?.trim();
  if (explicit !== undefined && explicit.length > 0) {
    return explicit;
  }

  const eventId = input.eventId?.trim();
  if (eventId !== undefined && eventId.length > 0) {
    return `evt:${eventId}`;
  }

  const normalizedServices = [...input.affectedServices]
    .map((service) => service.trim().toLowerCase())
    .sort()
    .join(',');
  const canonical = `${input.title.trim().toLowerCase()}|${input.severity}|${normalizedServices}`;
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export abstract class IncidentsStore {
  abstract findOrCreateByFingerprintScoped(
    input: CreateIncidentRecordInput
  ): Promise<FindOrCreateIncidentResult>;

  abstract updateWorkflowLinkScoped(
    input: UpdateIncidentWorkflowLinkInput
  ): Promise<IncidentRecord | undefined>;

  abstract listIncidentsScoped(
    organizationId: string,
    filter?: ListIncidentsFilter
  ): Promise<readonly IncidentRecord[]>;

  abstract findIncidentByIdScoped(
    organizationId: string,
    incidentId: string
  ): Promise<IncidentRecord | undefined>;
}
