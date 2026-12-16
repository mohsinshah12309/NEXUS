/**
 * @nexus/api - Incidents Intake, Deduplication, Webhook Verification & Workflow Trigger Service
 * Phase 20: Incident Intake API
 */

import crypto from 'node:crypto';

import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import type {
  CreateIncidentRequestDTO,
  CreateIncidentResponseDTO,
  IncidentResponseDTO,
  IncidentWebhookPayloadDTO,
  ListIncidentsQueryDTO,
} from '@nexus/contracts';
import { Observability } from '@nexus/observability';
import { asExecutionId, asOrganizationId } from '@nexus/shared';

import { OrganizationsStore } from '../organizations/organizations.store';
import { TemporalService } from '../temporal/temporal.service';
import { WorkflowsService } from '../workflows/workflows.service';

import { type IncidentRecord, IncidentsStore, computeIncidentFingerprint } from './incidents.store';

export const WEBHOOK_SIGNATURE_HEADER = 'x-nexus-signature';
export const WEBHOOK_TIMESTAMP_HEADER = 'x-nexus-timestamp';
export const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300;

export function signIncidentWebhookPayload(
  secret: string,
  timestampHeader: string,
  rawBody: string
): string {
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampHeader}.${rawBody}`)
    .digest('hex');
  return `sha256=${hmac}`;
}

function parseWebhookTimestampMs(rawTimestamp: string | undefined): number | undefined {
  const trimmed = rawTimestamp?.trim();
  if (trimmed === undefined || trimmed.length === 0 || !/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return undefined;
  }
  return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
}

function normalizeSignatureHex(rawSignature: string | undefined): string | undefined {
  const trimmed = rawSignature?.trim().toLowerCase();
  if (trimmed === undefined || trimmed.length === 0) {
    return undefined;
  }
  const value = trimmed.startsWith('sha256=') ? trimmed.slice(7) : trimmed;
  return /^[0-9a-f]{64}$/.test(value) ? value : undefined;
}

function toIncidentResponse(record: IncidentRecord): IncidentResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    title: record.title,
    description: record.description,
    severity: record.severity,
    status: record.status,
    source: record.source,
    fingerprint: record.fingerprint,
    affectedServices: [...record.affectedServices],
    autoApprove: record.autoApprove,
    executionId: record.executionId,
    workflowVersionId: record.workflowVersionId,
    temporalWorkflowId: record.temporalWorkflowId,
    temporalRunId: record.temporalRunId,
    workflowTriggerStatus: record.workflowTriggerStatus,
    execution:
      record.executionId !== null
        ? {
            executionId: record.executionId,
            workflowVersionId: record.workflowVersionId,
            temporalWorkflowId: record.temporalWorkflowId,
            temporalRunId: record.temporalRunId,
            triggerStatus: record.workflowTriggerStatus,
          }
        : null,
    metadata: { ...record.metadata },
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

@Injectable()
export class IncidentsService {
  private readonly logger = new Logger(IncidentsService.name);
  private readonly observability = new Observability();

  constructor(
    private readonly incidentsStore: IncidentsStore,
    private readonly organizationsStore: OrganizationsStore,
    private readonly workflowsService: WorkflowsService,
    private readonly temporalService: TemporalService
  ) {}

  async createIncident(input: {
    readonly organizationId: string;
    readonly dto: CreateIncidentRequestDTO;
    readonly createdBy: string | null;
    readonly eventId?: string | undefined;
  }): Promise<CreateIncidentResponseDTO> {
    if (input.dto.workflowVersionId !== undefined) {
      await this.workflowsService.assertWorkflowVersionExists(
        input.organizationId,
        input.dto.workflowVersionId
      );
    }

    const fingerprint = computeIncidentFingerprint({
      fingerprint: input.dto.fingerprint,
      eventId: input.eventId,
      title: input.dto.title,
      severity: input.dto.severity,
      affectedServices: input.dto.affectedServices,
    });

    const { incident, deduplicated } = await this.incidentsStore.findOrCreateByFingerprintScoped({
      organizationId: input.organizationId,
      title: input.dto.title,
      description: input.dto.description,
      severity: input.dto.severity,
      source: input.dto.source,
      fingerprint,
      affectedServices: input.dto.affectedServices,
      autoApprove: input.dto.autoApprove,
      workflowVersionId: input.dto.workflowVersionId ?? null,
      metadata: input.dto.metadata,
      createdBy: input.createdBy,
    });

    if (deduplicated) {
      return {
        ...toIncidentResponse(incident),
        deduplicated: true,
      };
    }

    let finalIncident = incident;
    if (input.dto.autoApprove) {
      finalIncident = await this.autoTriggerIncidentWorkflow(incident);
    }

    await this.dispatchN8nIncidentWebhook(finalIncident);

    return {
      ...toIncidentResponse(finalIncident),
      deduplicated: false,
    };
  }

  private async dispatchN8nIncidentWebhook(incident: IncidentRecord): Promise<void> {
    const rawUrl = process.env['N8N_WEBHOOK_URL']?.trim();
    if (rawUrl === undefined || rawUrl.length === 0) return;
    if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) return;

    try {
      await fetch(rawUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          event: 'incident.created',
          incidentId: incident.id,
          organizationId: incident.organizationId,
          title: incident.title,
          severity: incident.severity,
          executionId: incident.executionId,
          createdAt: incident.createdAt.toISOString(),
        }),
        signal: AbortSignal.timeout(2500),
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Optional n8n webhook notification failed for ${incident.id}: ${msg}`);
    }
  }

  private async autoTriggerIncidentWorkflow(incident: IncidentRecord): Promise<IncidentRecord> {
    const executionId = crypto.randomUUID();
    try {
      const payload = {
        executionId,
        incidentId: incident.id,
        organizationId: incident.organizationId,
        title: incident.title,
        description: incident.description,
        severity: incident.severity,
        affectedServices: incident.affectedServices,
        workflowVersionId: incident.workflowVersionId ?? undefined,
      };
      const started =
        incident.createdBy !== null &&
        incident.metadata['dashboardRelay'] === true &&
        process.env['TEMPORAL_ADDRESS'] === 'temporal-disabled.invalid:7233'
          ? { workflowId: await this.temporalService.queueDashboardIncident(payload), runId: null }
          : await this.temporalService.startIncidentInvestigationWorkflow(payload);

      this.observability.createSpan('incident.workflow.auto_triggered', {
        executionId: asExecutionId(executionId),
        organizationId: asOrganizationId(incident.organizationId),
      });

      const updated = await this.incidentsStore.updateWorkflowLinkScoped({
        organizationId: incident.organizationId,
        incidentId: incident.id,
        executionId,
        workflowVersionId: incident.workflowVersionId,
        temporalWorkflowId: started.workflowId,
        temporalRunId: started.runId,
        workflowTriggerStatus: 'triggered',
        status: 'triaging',
      });
      return updated ?? incident;
    } catch (error: unknown) {
      if (!(error instanceof ServiceUnavailableException)) {
        throw error;
      }

      this.logger.warn(
        `Incident ${incident.id} created with autoApprove=true but Temporal is unreachable: ${error.message}`
      );
      const updated = await this.incidentsStore.updateWorkflowLinkScoped({
        organizationId: incident.organizationId,
        incidentId: incident.id,
        executionId,
        workflowVersionId: incident.workflowVersionId,
        temporalWorkflowId: null,
        temporalRunId: null,
        workflowTriggerStatus: 'temporal_unavailable',
        status: 'open',
      });
      return updated ?? incident;
    }
  }

  async ingestSignedWebhook(input: {
    readonly payload: IncidentWebhookPayloadDTO;
    readonly rawBody: string;
    readonly signatureHeader: string | undefined;
    readonly timestampHeader: string | undefined;
    readonly nowMs?: number | undefined;
  }): Promise<CreateIncidentResponseDTO> {
    const timestampMs = parseWebhookTimestampMs(input.timestampHeader);
    if (timestampMs === undefined) {
      throw new UnauthorizedException('Missing or invalid webhook X-Nexus-Timestamp header');
    }

    const nowMs = input.nowMs ?? Date.now();
    if (Math.abs(nowMs - timestampMs) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS * 1000) {
      throw new UnauthorizedException(
        'Webhook timestamp outside 5-minute replay protection window'
      );
    }

    const signatureHex = normalizeSignatureHex(input.signatureHeader);
    if (signatureHex === undefined) {
      throw new UnauthorizedException('Missing or malformed webhook X-Nexus-Signature header');
    }

    const organization = await this.organizationsStore.findOrganizationByIdScoped(
      input.payload.organizationId
    );
    if (organization === undefined) {
      throw new UnauthorizedException('Unknown organization for incident webhook');
    }

    const orgSecret = organization.settings.webhookSecret?.trim();
    const envSecret = process.env['INCIDENT_WEBHOOK_SECRET']?.trim();
    const secret =
      orgSecret !== undefined && orgSecret.length > 0
        ? orgSecret
        : envSecret !== undefined && envSecret.length > 0
          ? envSecret
          : undefined;
    if (secret === undefined) {
      throw new UnauthorizedException(
        'Incident webhook secret is not configured for target organization'
      );
    }

    const expectedHex = crypto
      .createHmac('sha256', secret)
      .update(`${input.timestampHeader?.trim() ?? ''}.${input.rawBody}`)
      .digest('hex');

    const providedBuffer = Buffer.from(signatureHex, 'hex');
    const expectedBuffer = Buffer.from(expectedHex, 'hex');
    if (
      providedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      throw new UnauthorizedException('Invalid webhook HMAC-SHA256 signature');
    }

    return this.createIncident({
      organizationId: organization.id,
      createdBy: null,
      eventId: input.payload.eventId,
      dto: {
        title: input.payload.title,
        description: input.payload.description,
        severity: input.payload.severity,
        affectedServices: input.payload.affectedServices,
        source: 'webhook',
        fingerprint: input.payload.fingerprint,
        autoApprove: input.payload.autoApprove,
        workflowVersionId: input.payload.workflowVersionId,
        metadata: input.payload.metadata,
      },
    });
  }

  async listIncidents(
    organizationId: string,
    query: ListIncidentsQueryDTO = {}
  ): Promise<readonly IncidentResponseDTO[]> {
    const records = await this.incidentsStore.listIncidentsScoped(organizationId, query);
    return records.map(toIncidentResponse);
  }

  async getIncidentById(organizationId: string, incidentId: string): Promise<IncidentResponseDTO> {
    const record = await this.incidentsStore.findIncidentByIdScoped(organizationId, incidentId);
    if (record === undefined) {
      throw new NotFoundException(`Incident "${incidentId}" not found`);
    }
    return toIncidentResponse(record);
  }
}
