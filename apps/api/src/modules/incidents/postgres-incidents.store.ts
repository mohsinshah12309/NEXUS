/**
 * @nexus/api - PostgreSQL Incidents Store (Drizzle ORM)
 * Phase 20: Tenant-scoped incident persistence & fingerprint deduplication
 */

import { Injectable } from '@nestjs/common';
import { type SQL, desc, eq } from 'drizzle-orm';

import { type IncidentRow, incidents } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import {
  type CreateIncidentRecordInput,
  type FindOrCreateIncidentResult,
  type IncidentRecord,
  type IncidentsStore,
  type ListIncidentsFilter,
  type UpdateIncidentWorkflowLinkInput,
} from './incidents.store';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const INCIDENT_SELECT_COLUMNS = {
  id: incidents.id,
  organizationId: incidents.organizationId,
  title: incidents.title,
  description: incidents.description,
  severity: incidents.severity,
  status: incidents.status,
  source: incidents.source,
  fingerprint: incidents.fingerprint,
  affectedServices: incidents.affectedServices,
  autoApprove: incidents.autoApprove,
  executionId: incidents.executionId,
  workflowVersionId: incidents.workflowVersionId,
  temporalWorkflowId: incidents.temporalWorkflowId,
  temporalRunId: incidents.temporalRunId,
  workflowTriggerStatus: incidents.workflowTriggerStatus,
  metadata: incidents.metadata,
  createdBy: incidents.createdBy,
  createdAt: incidents.createdAt,
  updatedAt: incidents.updatedAt,
} as const;

function mapIncidentRow(row: IncidentRow): IncidentRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    title: row.title,
    description: row.description,
    severity: row.severity,
    status: row.status,
    source: row.source,
    fingerprint: row.fingerprint,
    affectedServices: row.affectedServices,
    autoApprove: row.autoApprove,
    executionId: row.executionId,
    workflowVersionId: row.workflowVersionId,
    temporalWorkflowId: row.temporalWorkflowId,
    temporalRunId: row.temporalRunId,
    workflowTriggerStatus: row.workflowTriggerStatus,
    metadata: row.metadata,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class PostgresIncidentsStore extends TenantScopedPgRepository implements IncidentsStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async findOrCreateByFingerprintScoped(
    input: CreateIncidentRecordInput
  ): Promise<FindOrCreateIncidentResult> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    return db.transaction(async (tx) => {
      const inserted = await tx
        .insert(incidents)
        .values({
          organizationId: scopedOrgId,
          title: input.title,
          description: input.description,
          severity: input.severity,
          status: 'open',
          source: input.source,
          fingerprint: input.fingerprint,
          affectedServices: [...input.affectedServices],
          autoApprove: input.autoApprove,
          workflowVersionId: input.workflowVersionId,
          workflowTriggerStatus: 'not_requested',
          metadata: { ...input.metadata },
          createdBy: input.createdBy,
        })
        .onConflictDoNothing({
          target: [incidents.organizationId, incidents.fingerprint],
        })
        .returning(INCIDENT_SELECT_COLUMNS);

      const createdRow = inserted[0];
      if (createdRow !== undefined) {
        return {
          incident: mapIncidentRow(createdRow),
          deduplicated: false,
        };
      }

      const existingRows = await tx
        .select(INCIDENT_SELECT_COLUMNS)
        .from(incidents)
        .where(
          this.scopeWhere(
            incidents.organizationId,
            scopedOrgId,
            eq(incidents.fingerprint, input.fingerprint)
          )
        )
        .limit(1);

      const existingRow = existingRows[0];
      if (existingRow === undefined) {
        throw new Error('Failed to load deduplicated incident row');
      }

      return {
        incident: mapIncidentRow(existingRow),
        deduplicated: true,
      };
    });
  }

  async updateWorkflowLinkScoped(
    input: UpdateIncidentWorkflowLinkInput
  ): Promise<IncidentRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    const updatedRows = await db
      .update(incidents)
      .set({
        executionId: input.executionId,
        workflowVersionId: input.workflowVersionId,
        temporalWorkflowId: input.temporalWorkflowId,
        temporalRunId: input.temporalRunId,
        workflowTriggerStatus: input.workflowTriggerStatus,
        status: input.status,
        updatedAt: new Date(),
      })
      .where(
        this.scopeWhere(incidents.organizationId, scopedOrgId, eq(incidents.id, input.incidentId))
      )
      .returning(INCIDENT_SELECT_COLUMNS);

    const row = updatedRows[0];
    return row !== undefined ? mapIncidentRow(row) : undefined;
  }

  async listIncidentsScoped(
    organizationId: string,
    filter: ListIncidentsFilter = {}
  ): Promise<readonly IncidentRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const predicates: SQL[] = [];
    if (filter.status !== undefined) {
      predicates.push(eq(incidents.status, filter.status));
    }
    if (filter.severity !== undefined) {
      predicates.push(eq(incidents.severity, filter.severity));
    }
    if (filter.source !== undefined) {
      predicates.push(eq(incidents.source, filter.source));
    }

    const rows = await db
      .select(INCIDENT_SELECT_COLUMNS)
      .from(incidents)
      .where(this.scopeWhere(incidents.organizationId, scopedOrgId, ...predicates))
      .orderBy(desc(incidents.createdAt));

    return rows.map(mapIncidentRow);
  }

  async findIncidentByIdScoped(
    organizationId: string,
    incidentId: string
  ): Promise<IncidentRecord | undefined> {
    if (!UUID_REGEX.test(incidentId)) {
      return undefined;
    }

    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(INCIDENT_SELECT_COLUMNS)
      .from(incidents)
      .where(this.scopeWhere(incidents.organizationId, scopedOrgId, eq(incidents.id, incidentId)))
      .limit(1);

    const row = rows[0];
    return row !== undefined ? mapIncidentRow(row) : undefined;
  }
}
