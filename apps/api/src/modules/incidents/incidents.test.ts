import 'reflect-metadata';
import crypto from 'node:crypto';

import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { OrganizationRecord, OrganizationsStore } from '../organizations/organizations.store';
import type { TemporalService } from '../temporal/temporal.service';
import type { WorkflowsService } from '../workflows/workflows.service';

import { IncidentsService, signIncidentWebhookPayload } from './incidents.service';
import {
  type CreateIncidentRecordInput,
  type FindOrCreateIncidentResult,
  type IncidentRecord,
  IncidentsStore,
  type ListIncidentsFilter,
  type UpdateIncidentWorkflowLinkInput,
} from './incidents.store';

class InMemoryIncidentsStore extends IncidentsStore {
  private readonly records = new Map<string, IncidentRecord>();

  async findOrCreateByFingerprintScoped(
    input: CreateIncidentRecordInput
  ): Promise<FindOrCreateIncidentResult> {
    for (const existing of this.records.values()) {
      if (
        existing.organizationId === input.organizationId &&
        existing.fingerprint === input.fingerprint
      ) {
        return { incident: existing, deduplicated: true };
      }
    }

    const now = new Date();
    const record: IncidentRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      title: input.title,
      description: input.description,
      severity: input.severity,
      status: 'open',
      source: input.source,
      fingerprint: input.fingerprint,
      affectedServices: [...input.affectedServices],
      autoApprove: input.autoApprove,
      executionId: null,
      workflowVersionId: input.workflowVersionId,
      temporalWorkflowId: null,
      temporalRunId: null,
      workflowTriggerStatus: 'not_requested',
      metadata: { ...input.metadata },
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(record.id, record);
    return { incident: record, deduplicated: false };
  }

  async updateWorkflowLinkScoped(
    input: UpdateIncidentWorkflowLinkInput
  ): Promise<IncidentRecord | undefined> {
    const existing = this.records.get(input.incidentId);
    if (existing === undefined || existing.organizationId !== input.organizationId) {
      return undefined;
    }

    const updated: IncidentRecord = {
      ...existing,
      executionId: input.executionId,
      workflowVersionId: input.workflowVersionId,
      temporalWorkflowId: input.temporalWorkflowId,
      temporalRunId: input.temporalRunId,
      workflowTriggerStatus: input.workflowTriggerStatus,
      status: input.status,
      updatedAt: new Date(),
    };
    this.records.set(updated.id, updated);
    return updated;
  }

  async listIncidentsScoped(
    organizationId: string,
    filter: ListIncidentsFilter = {}
  ): Promise<readonly IncidentRecord[]> {
    return Array.from(this.records.values()).filter(
      (item) =>
        item.organizationId === organizationId &&
        (filter.status === undefined || item.status === filter.status) &&
        (filter.severity === undefined || item.severity === filter.severity) &&
        (filter.source === undefined || item.source === filter.source)
    );
  }

  async findIncidentByIdScoped(
    organizationId: string,
    incidentId: string
  ): Promise<IncidentRecord | undefined> {
    const record = this.records.get(incidentId);
    return record !== undefined && record.organizationId === organizationId ? record : undefined;
  }
}

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_A = '33333333-3333-4333-8333-333333333333';
const WEBHOOK_SECRET = 'nexus-webhook-secret-key-0123456789';

function createOrganizationsStoreStub(): OrganizationsStore {
  const now = new Date();
  const orgA: OrganizationRecord = {
    id: ORG_A,
    name: 'Org A',
    slug: 'org-a',
    plan: 'starter',
    settings: { webhookSecret: WEBHOOK_SECRET },
    createdAt: now,
    updatedAt: now,
  };
  return {
    findOrganizationByIdScoped: vi.fn(async (id: string) => (id === ORG_A ? orgA : undefined)),
  } as unknown as OrganizationsStore;
}

describe('Phase 20 IncidentsService unit tests', () => {
  it('auto-triggers workflow when autoApprove=true and deduplicates identical incidents by fingerprint', async () => {
    const store = new InMemoryIncidentsStore();
    const startIncidentInvestigationWorkflow = vi.fn().mockResolvedValue({
      workflowId: 'incident-wf-1',
      runId: 'run-wf-1',
      namespace: 'nexus-default',
      taskQueue: 'nexus-incident-queue',
    });
    const service = new IncidentsService(
      store,
      createOrganizationsStoreStub(),
      { assertWorkflowVersionExists: vi.fn() } as unknown as WorkflowsService,
      { startIncidentInvestigationWorkflow } as unknown as TemporalService
    );

    const first = await service.createIncident({
      organizationId: ORG_A,
      createdBy: USER_A,
      dto: {
        title: 'Checkout 502 spike',
        description: 'Upstream gateway timeout in eu-west-1',
        severity: 'critical',
        affectedServices: ['checkout-api', 'edge-proxy'],
        source: 'manual',
        autoApprove: true,
        metadata: { region: 'eu-west-1' },
      },
    });

    expect(first.deduplicated).toBe(false);
    expect(first.status).toBe('triaging');
    expect(first.workflowTriggerStatus).toBe('triggered');
    expect(first.execution?.temporalWorkflowId).toBe('incident-wf-1');
    expect(startIncidentInvestigationWorkflow).toHaveBeenCalledTimes(1);

    const duplicate = await service.createIncident({
      organizationId: ORG_A,
      createdBy: USER_A,
      dto: {
        title: 'Checkout 502 spike',
        description: 'Upstream gateway timeout in eu-west-1 (duplicate alert)',
        severity: 'critical',
        affectedServices: ['edge-proxy', 'checkout-api'],
        source: 'manual',
        autoApprove: true,
        metadata: {},
      },
    });

    expect(duplicate.deduplicated).toBe(true);
    expect(duplicate.id).toBe(first.id);
    expect(startIncidentInvestigationWorkflow).toHaveBeenCalledTimes(1);

    const fetched = await service.getIncidentById(ORG_A, first.id);
    expect(fetched.execution?.executionId).toBe(first.executionId);

    await expect(service.getIncidentById(ORG_B, first.id)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('records temporal_unavailable without faking execution when Temporal is unreachable', async () => {
    const store = new InMemoryIncidentsStore();
    const startIncidentInvestigationWorkflow = vi
      .fn()
      .mockRejectedValue(new ServiceUnavailableException('Temporal unreachable'));

    const service = new IncidentsService(
      store,
      createOrganizationsStoreStub(),
      { assertWorkflowVersionExists: vi.fn() } as unknown as WorkflowsService,
      { startIncidentInvestigationWorkflow } as unknown as TemporalService
    );

    const created = await service.createIncident({
      organizationId: ORG_A,
      createdBy: USER_A,
      dto: {
        title: 'Redis latency alert',
        description: 'Read latency > 200ms',
        severity: 'high',
        affectedServices: ['redis-cache'],
        source: 'manual',
        autoApprove: true,
        metadata: {},
      },
    });

    expect(created.workflowTriggerStatus).toBe('temporal_unavailable');
    expect(created.temporalWorkflowId).toBeNull();
    expect(created.executionId).not.toBeNull();
    expect(created.status).toBe('open');
  });

  it('verifies HMAC-SHA256 webhook signature & replay window and rejects tampered payloads', async () => {
    const store = new InMemoryIncidentsStore();
    const service = new IncidentsService(
      store,
      createOrganizationsStoreStub(),
      { assertWorkflowVersionExists: vi.fn() } as unknown as WorkflowsService,
      {
        startIncidentInvestigationWorkflow: vi.fn().mockResolvedValue({
          workflowId: 'wf-hook',
          runId: 'run-hook',
          namespace: 'nexus-default',
          taskQueue: 'nexus-incident-queue',
        }),
      } as unknown as TemporalService
    );

    const payload = {
      organizationId: ORG_A,
      title: 'Database pool exhausted',
      description: 'Max connections reached on primary cluster',
      severity: 'critical' as const,
      affectedServices: ['postgres-primary'],
      eventId: 'pd-evt-100',
      autoApprove: true,
      metadata: { monitor: 'pagerduty' },
    };
    const rawBody = JSON.stringify(payload);
    const nowSec = 1_750_000_000;
    const timestampHeader = String(nowSec);
    const validSignature = signIncidentWebhookPayload(WEBHOOK_SECRET, timestampHeader, rawBody);

    const ingested = await service.ingestSignedWebhook({
      payload,
      rawBody,
      signatureHeader: validSignature,
      timestampHeader,
      nowMs: nowSec * 1000,
    });

    expect(ingested.source).toBe('webhook');
    expect(ingested.deduplicated).toBe(false);
    expect(ingested.createdBy).toBeNull();

    // Tampered payload rejected with 401
    await expect(
      service.ingestSignedWebhook({
        payload,
        rawBody: JSON.stringify({ ...payload, severity: 'low' }),
        signatureHeader: validSignature,
        timestampHeader,
        nowMs: nowSec * 1000,
      })
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Expired timestamp (>5 min) rejected with 401
    await expect(
      service.ingestSignedWebhook({
        payload,
        rawBody,
        signatureHeader: validSignature,
        timestampHeader,
        nowMs: (nowSec + 301) * 1000,
      })
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // Identical webhook eventId deduplicates cleanly
    const replay = await service.ingestSignedWebhook({
      payload,
      rawBody,
      signatureHeader: validSignature,
      timestampHeader,
      nowMs: (nowSec + 10) * 1000,
    });
    expect(replay.deduplicated).toBe(true);
    expect(replay.id).toBe(ingested.id);

    const filtered = await service.listIncidents(ORG_A, {
      source: 'webhook',
      severity: 'critical',
    });
    expect(filtered).toHaveLength(1);
  });
});
