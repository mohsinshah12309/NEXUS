/**
 * @nexus/api - Dead Letter Queue Service
 * Phase 35: Permanent Failure Routing, Retry/Abort/Escalate Actions, Metrics, Admin Alerting & CSV Export
 */

import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import type {
  DeadLetterQueueItemResponseDTO,
  DlqActionRequestDTO,
  DlqBreakdownMetricDTO,
  DlqMetricsResponseDTO,
  EnqueueDlqRequestDTO,
  ListDlqQueryDTO,
} from '@nexus/contracts';
import { type AuthenticatedUser, DEFAULT_DLQ_ALERT_THRESHOLD } from '@nexus/shared';

import { escapeCsvCell } from '../../common/csv';
import { AuditService } from '../audit/audit.service';

import { type DlqRecord, DlqStore } from './dlq.store';

export const DLQ_ALERT_NOTIFIER_TOKEN = 'NEXUS_DLQ_ALERT_NOTIFIER';

export interface DlqThresholdAlertPayload {
  readonly organizationId: string;
  readonly pendingCount: number;
  readonly threshold: number;
  readonly latestEntryId: string;
  readonly latestExecutionId: string;
  readonly triggeredAt: string;
}

export interface DlqAlertNotifier {
  notifyOrgAdmin(alert: DlqThresholdAlertPayload): Promise<void>;
}

export interface DlqWebhookDeliveryRecord {
  readonly alert: DlqThresholdAlertPayload;
  readonly webhookUrl: string | null;
  readonly status: 'delivered' | 'failed' | 'unconfigured';
  readonly httpStatus?: number | undefined;
  readonly error?: string | undefined;
  readonly attemptedAt: string;
}

function parseDlqWebhookUrl(rawUrl: string | undefined): string | null {
  if (rawUrl === undefined || rawUrl.trim().length === 0) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export class StubDlqAlertNotifier implements DlqAlertNotifier {
  private readonly logger = new Logger(StubDlqAlertNotifier.name);
  readonly sentAlerts: DlqThresholdAlertPayload[] = [];

  async notifyOrgAdmin(alert: DlqThresholdAlertPayload): Promise<void> {
    this.sentAlerts.push(alert);
    this.logger.warn(
      JSON.stringify({
        event: 'dlq_threshold_exceeded',
        organizationId: alert.organizationId,
        pendingCount: alert.pendingCount,
        threshold: alert.threshold,
        latestExecutionId: alert.latestExecutionId,
      })
    );
  }
}

/**
 * Real outbound webhook notifier for DLQ threshold alerts.
 * Reads DLQ_ALERT_WEBHOOK_URL (or injected URL) and degrades safely to structured logging when unconfigured.
 */
export class WebhookDlqAlertNotifier implements DlqAlertNotifier {
  private readonly logger = new Logger(WebhookDlqAlertNotifier.name);
  readonly sentAlerts: DlqThresholdAlertPayload[] = [];
  readonly deliveryHistory: DlqWebhookDeliveryRecord[] = [];

  constructor(
    private readonly webhookUrl?: string | undefined,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 3000
  ) {}

  async notifyOrgAdmin(alert: DlqThresholdAlertPayload): Promise<void> {
    this.sentAlerts.push(alert);
    const resolvedUrl = parseDlqWebhookUrl(this.webhookUrl ?? process.env['DLQ_ALERT_WEBHOOK_URL']);
    const attemptedAt = new Date().toISOString();

    if (resolvedUrl === null) {
      this.logger.warn(
        JSON.stringify({
          event: 'dlq_threshold_exceeded_unconfigured',
          organizationId: alert.organizationId,
          pendingCount: alert.pendingCount,
          threshold: alert.threshold,
          latestExecutionId: alert.latestExecutionId,
        })
      );
      this.deliveryHistory.push({
        alert,
        webhookUrl: null,
        status: 'unconfigured',
        attemptedAt,
      });
      return;
    }

    try {
      const response = await this.fetchImpl(resolvedUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'dlq_threshold_exceeded', ...alert }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (response.ok) {
        this.deliveryHistory.push({
          alert,
          webhookUrl: resolvedUrl,
          status: 'delivered',
          httpStatus: response.status,
          attemptedAt,
        });
        return;
      }

      this.logger.warn(
        `DLQ alert webhook to ${resolvedUrl} returned HTTP ${response.status} (org=${alert.organizationId})`
      );
      this.deliveryHistory.push({
        alert,
        webhookUrl: resolvedUrl,
        status: 'failed',
        httpStatus: response.status,
        error: `HTTP ${response.status}`,
        attemptedAt,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`DLQ alert webhook to ${resolvedUrl} failed: ${message}`);
      this.deliveryHistory.push({
        alert,
        webhookUrl: resolvedUrl,
        status: 'failed',
        error: message,
        attemptedAt,
      });
    }
  }
}

function toDlqResponse(record: DlqRecord): DeadLetterQueueItemResponseDTO {
  return {
    id: record.id,
    organizationId: record.organizationId,
    executionId: record.executionId,
    agentId: record.agentId,
    toolId: record.toolId,
    errorType: record.errorType,
    failureReason: record.failureReason,
    failedAt: record.failedAt.toISOString(),
    retryCount: record.retryCount,
    maxRetries: record.maxRetries,
    resolutionStatus: record.resolutionStatus,
    escalatedTo: record.escalatedTo,
    resolvedBy: record.resolvedBy,
    resolvedAt: record.resolvedAt !== null ? record.resolvedAt.toISOString() : null,
    resolutionNotes: record.resolutionNotes,
    metadata: { ...record.metadata },
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function computeBreakdown(
  items: readonly DlqRecord[],
  extractor: (item: DlqRecord) => string
): DlqBreakdownMetricDTO[] {
  if (items.length === 0) {
    return [];
  }
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = extractor(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({
      key,
      count,
      failureShare: Number((count / items.length).toFixed(4)),
    }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export function serializeDlqToCsv(entries: readonly DeadLetterQueueItemResponseDTO[]): string {
  const header = [
    'dlqId',
    'organizationId',
    'executionId',
    'agentId',
    'toolId',
    'errorType',
    'failureReason',
    'failedAt',
    'retryCount',
    'maxRetries',
    'resolutionStatus',
    'escalatedTo',
    'resolvedBy',
    'resolvedAt',
    'resolutionNotes',
  ].join(',');

  if (entries.length === 0) {
    return `${header}\n`;
  }

  const rows = entries.map((entry) =>
    [
      entry.id,
      entry.organizationId,
      entry.executionId,
      entry.agentId ?? '',
      entry.toolId ?? '',
      entry.errorType,
      entry.failureReason,
      entry.failedAt,
      entry.retryCount,
      entry.maxRetries,
      entry.resolutionStatus,
      entry.escalatedTo ?? '',
      entry.resolvedBy ?? '',
      entry.resolvedAt ?? '',
      entry.resolutionNotes ?? '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return `${header}\n${rows.join('\n')}\n`;
}

@Injectable()
export class DlqService {
  private readonly alertThreshold: number;
  private readonly alertNotifier: DlqAlertNotifier;
  private readonly fallbackWebhookNotifier = new WebhookDlqAlertNotifier();

  constructor(
    private readonly dlqStore: DlqStore,
    private readonly auditService: AuditService,
    @Optional() @Inject(DLQ_ALERT_NOTIFIER_TOKEN) alertNotifier?: DlqAlertNotifier,
    @Optional() thresholdOverride?: number
  ) {
    this.alertNotifier = alertNotifier ?? new WebhookDlqAlertNotifier();
    const envThreshold = Number(process.env['DLQ_ALERT_THRESHOLD'] ?? DEFAULT_DLQ_ALERT_THRESHOLD);
    const resolved =
      thresholdOverride ??
      (Number.isFinite(envThreshold) && envThreshold > 0
        ? Math.floor(envThreshold)
        : DEFAULT_DLQ_ALERT_THRESHOLD);
    this.alertThreshold = Math.max(1, resolved);
  }

  async enqueueFailedExecution(params: {
    readonly organizationId: string;
    readonly actorUserId?: string | null | undefined;
    readonly actorEmail?: string | null | undefined;
    readonly dto: EnqueueDlqRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<DeadLetterQueueItemResponseDTO> {
    const entry = await this.dlqStore.enqueueScoped({
      organizationId: params.organizationId,
      executionId: params.dto.executionId,
      agentId: params.dto.agentId ?? null,
      toolId: params.dto.toolId ?? null,
      errorType: params.dto.errorType,
      failureReason: params.dto.failureReason,
      retryCount: params.dto.retryCount,
      maxRetries: params.dto.maxRetries,
      metadata: params.dto.metadata,
    });

    await this.auditService.recordSecurityEvent({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId ?? null,
      actorEmail: params.actorEmail ?? null,
      action: 'DLQ_EXECUTION_ENQUEUED',
      resource: `/api/v1/dlq/${entry.id}`,
      requiredPermission: 'executions:write',
      outcome: 'allowed',
      reason: `Execution "${entry.executionId}" moved to DLQ (${entry.errorType}, retries=${entry.retryCount}/${entry.maxRetries})`,
      ipAddress: params.ipAddress ?? null,
    });

    const pendingItems = await this.dlqStore.listScoped({
      organizationId: params.organizationId,
      resolutionStatus: 'pending',
      limit: 200,
    });

    if (pendingItems.length > this.alertThreshold) {
      const alertPayload: DlqThresholdAlertPayload = {
        organizationId: params.organizationId,
        pendingCount: pendingItems.length,
        threshold: this.alertThreshold,
        latestEntryId: entry.id,
        latestExecutionId: entry.executionId,
        triggeredAt: new Date().toISOString(),
      };
      await this.alertNotifier.notifyOrgAdmin(alertPayload);
      if (
        this.alertNotifier instanceof StubDlqAlertNotifier &&
        (process.env['DLQ_ALERT_WEBHOOK_URL']?.trim().length ?? 0) > 0
      ) {
        await this.fallbackWebhookNotifier.notifyOrgAdmin(alertPayload);
      }

      await this.auditService.recordSecurityEvent({
        organizationId: params.organizationId,
        actorUserId: params.actorUserId ?? null,
        actorEmail: params.actorEmail ?? null,
        action: 'DLQ_THRESHOLD_ALERT',
        resource: 'dlq',
        requiredPermission: null,
        outcome: 'allowed',
        reason: `DLQ alert: ${pendingItems.length} pending items exceed threshold (${this.alertThreshold})`,
        ipAddress: params.ipAddress ?? null,
      });
    }

    return toDlqResponse(entry);
  }

  async listEntries(
    organizationId: string,
    query: ListDlqQueryDTO
  ): Promise<readonly DeadLetterQueueItemResponseDTO[]> {
    const rows = await this.dlqStore.listScoped({
      organizationId,
      resolutionStatus: query.resolutionStatus,
      agentId: query.agentId,
      toolId: query.toolId,
      errorType: query.errorType,
      limit: query.limit,
    });
    return rows.map(toDlqResponse);
  }

  async getMetrics(organizationId: string): Promise<DlqMetricsResponseDTO> {
    const items = await this.dlqStore.listScoped({
      organizationId,
      limit: 200,
    });
    const pendingCount = items.filter((item) => item.resolutionStatus === 'pending').length;

    return {
      organizationId,
      totalEntries: items.length,
      pendingCount,
      alertThreshold: this.alertThreshold,
      alertTriggered: pendingCount > this.alertThreshold,
      byAgent: computeBreakdown(items, (item) => item.agentId ?? 'unassigned'),
      byTool: computeBreakdown(items, (item) => item.toolId ?? 'none'),
      byErrorType: computeBreakdown(items, (item) => item.errorType),
    };
  }

  async exportCsv(
    organizationId: string,
    query: ListDlqQueryDTO
  ): Promise<{ readonly filename: string; readonly contentType: string; readonly body: string }> {
    const entries = await this.listEntries(organizationId, query);
    return {
      filename: `dlq-${organizationId}-postmortem.csv`,
      contentType: 'text/csv; charset=utf-8',
      body: serializeDlqToCsv(entries),
    };
  }

  private async transitionEntry(params: {
    readonly user: AuthenticatedUser;
    readonly id: string;
    readonly action: 'retry' | 'abort' | 'escalate';
    readonly dto: DlqActionRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<DeadLetterQueueItemResponseDTO> {
    const existing = await this.dlqStore.findByIdScoped(params.user.organizationId, params.id);
    if (existing === undefined) {
      throw new NotFoundException(`DLQ entry "${params.id}" not found`);
    }

    if (existing.resolutionStatus === 'aborted') {
      throw new ConflictException(`DLQ entry "${params.id}" has already been aborted`);
    }

    const now = new Date();
    let updated: DlqRecord | undefined;
    let auditAction = 'DLQ_ENTRY_UPDATED';

    if (params.action === 'retry') {
      auditAction = 'DLQ_ENTRY_RETRIED';
      updated = await this.dlqStore.updateResolutionScoped({
        organizationId: params.user.organizationId,
        id: params.id,
        resolutionStatus: 'retried',
        retryCount: existing.retryCount + 1,
        resolvedBy: params.user.userId,
        resolvedAt: now,
        resolutionNotes: params.dto.notes ?? 'Manual retry triggered from DLQ console',
      });
    } else if (params.action === 'abort') {
      auditAction = 'DLQ_ENTRY_ABORTED';
      updated = await this.dlqStore.updateResolutionScoped({
        organizationId: params.user.organizationId,
        id: params.id,
        resolutionStatus: 'aborted',
        resolvedBy: params.user.userId,
        resolvedAt: now,
        resolutionNotes: params.dto.notes ?? 'Aborted after post-mortem triage',
      });
    } else {
      auditAction = 'DLQ_ENTRY_ESCALATED';
      const target = params.dto.escalatedTo ?? 'org-admin';
      updated = await this.dlqStore.updateResolutionScoped({
        organizationId: params.user.organizationId,
        id: params.id,
        resolutionStatus: 'escalated',
        escalatedTo: target,
        resolvedBy: params.user.userId,
        resolvedAt: now,
        resolutionNotes: params.dto.notes ?? `Escalated to ${target}`,
      });
    }

    if (updated === undefined) {
      throw new NotFoundException(`DLQ entry "${params.id}" could not be updated`);
    }

    await this.auditService.recordSecurityEvent({
      organizationId: params.user.organizationId,
      actorUserId: params.user.userId,
      actorEmail: params.user.email,
      action: auditAction,
      resource: `/api/v1/dlq/${params.id}/${params.action}`,
      requiredPermission: 'executions:write',
      outcome: 'allowed',
      reason: `DLQ ${params.action} for execution "${updated.executionId}": ${updated.resolutionNotes ?? ''}`,
      ipAddress: params.ipAddress ?? null,
    });

    return toDlqResponse(updated);
  }

  async retryEntry(params: {
    readonly user: AuthenticatedUser;
    readonly id: string;
    readonly dto: DlqActionRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<DeadLetterQueueItemResponseDTO> {
    return this.transitionEntry({ ...params, action: 'retry' });
  }

  async abortEntry(params: {
    readonly user: AuthenticatedUser;
    readonly id: string;
    readonly dto: DlqActionRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<DeadLetterQueueItemResponseDTO> {
    return this.transitionEntry({ ...params, action: 'abort' });
  }

  async escalateEntry(params: {
    readonly user: AuthenticatedUser;
    readonly id: string;
    readonly dto: DlqActionRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<DeadLetterQueueItemResponseDTO> {
    return this.transitionEntry({ ...params, action: 'escalate' });
  }
}
