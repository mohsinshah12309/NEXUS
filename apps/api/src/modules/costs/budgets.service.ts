/**
 * @nexus/api - Organization & Agent Budget Enforcement Service
 * Phase 40: Hard Spending Limits (80% Alert, 100% Block on New Executions, Carry-Over & Monthly Reset)
 */

import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';

import type {
  BudgetCheckRequestDTO,
  BudgetCheckResponseDTO,
  BudgetStatusResponseDTO,
  UpsertBudgetLimitRequestDTO,
} from '@nexus/contracts';
import { type AuthenticatedUser, roundUsd4 } from '@nexus/shared';

import { AuditService } from '../audit/audit.service';

import { CostsStore, type PersistedBudgetLimit } from './costs.store';

export const BUDGET_WEBHOOK_FETCH_TOKEN = 'NEXUS_BUDGET_WEBHOOK_FETCH';
const DEFAULT_WEBHOOK_TIMEOUT_MS = 3000;

export interface DispatchedBudgetAlert {
  readonly organizationId: string;
  readonly budgetId: string;
  readonly agentId: string | null;
  readonly periodMonth: string;
  readonly utilizationPct: number;
  readonly currentSpendUsd: number;
  readonly effectiveLimitUsd: number;
  readonly webhookUrl: string | null;
  readonly dispatchedAt: string;
  readonly deliveryStatus?: 'delivered' | 'failed' | 'skipped' | undefined;
  readonly httpStatus?: number | undefined;
  readonly deliveryError?: string | undefined;
}

function parseHttpWebhookUrl(rawUrl: string | null | undefined): string | null {
  if (rawUrl === null || rawUrl === undefined || rawUrl.trim().length === 0) {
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

export function getBillingMonthWindow(now: Date = new Date()): {
  readonly periodMonth: string;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly elapsedDays: number;
  readonly daysInMonth: number;
} {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const periodStart = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  const periodEnd = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0));
  const daysInMonth = Math.round((periodEnd.getTime() - periodStart.getTime()) / 86_400_000);
  const elapsedDays = Math.max(1, now.getUTCDate());
  return {
    periodMonth: `${year}-${String(month + 1).padStart(2, '0')}`,
    periodStart,
    periodEnd,
    elapsedDays,
    daysInMonth,
  };
}

@Injectable()
export class BudgetsService {
  private readonly logger = new Logger(BudgetsService.name);
  readonly dispatchedAlerts: DispatchedBudgetAlert[] = [];

  constructor(
    private readonly costsStore: CostsStore,
    @Optional() private readonly auditService?: AuditService,
    @Optional() @Inject(BUDGET_WEBHOOK_FETCH_TOKEN) private readonly fetchImpl?: typeof fetch
  ) {}

  async upsertBudgetLimit(params: {
    readonly user: AuthenticatedUser;
    readonly dto: UpsertBudgetLimitRequestDTO;
    readonly ipAddress?: string | undefined;
  }): Promise<BudgetStatusResponseDTO> {
    const saved = await this.costsStore.upsertBudgetLimitScoped({
      organizationId: params.user.organizationId,
      agentId: params.dto.agentId ?? null,
      monthlyLimitUsd: params.dto.monthlyLimitUsd,
      alertThresholdPct: params.dto.alertThresholdPct,
      hardLimitPct: params.dto.hardLimitPct,
      carryOver: params.dto.carryOver,
      carriedOverBalanceUsd: params.dto.carriedOverBalanceUsd,
      resetDayOfMonth: params.dto.resetDayOfMonth,
      webhookUrl: params.dto.webhookUrl ?? null,
      createdBy: params.user.userId,
    });

    await this.auditService?.recordSecurityEvent({
      organizationId: params.user.organizationId,
      actorUserId: params.user.userId,
      actorEmail: params.user.email,
      action: 'BUDGET_LIMIT_CONFIGURED',
      resource:
        params.dto.agentId !== undefined ? `agents/${params.dto.agentId}/budget` : 'org/budget',
      requiredPermission: 'settings:write',
      outcome: 'allowed',
      reason: `Configured monthly budget $${roundUsd4(params.dto.monthlyLimitUsd).toFixed(4)} (alert ${params.dto.alertThresholdPct}%, hard ${params.dto.hardLimitPct}%, carryOver=${params.dto.carryOver})`,
      ipAddress: params.ipAddress ?? null,
    });

    return this.computeStatusForLimit(saved);
  }

  async listBudgetStatuses(organizationId: string): Promise<readonly BudgetStatusResponseDTO[]> {
    const limits = await this.costsStore.listBudgetLimitsScoped(organizationId);
    const statuses: BudgetStatusResponseDTO[] = [];
    for (const limit of limits) {
      statuses.push(await this.computeStatusForLimit(limit));
    }
    return statuses;
  }

  async checkBudget(params: {
    readonly organizationId: string;
    readonly dto: BudgetCheckRequestDTO;
    readonly actorUserId?: string | undefined;
    readonly actorEmail?: string | undefined;
  }): Promise<BudgetCheckResponseDTO> {
    const limits = await this.costsStore.listBudgetLimitsScoped(params.organizationId);
    if (limits.length === 0) {
      return {
        allowed: true,
        inProgressAllowed: true,
        reason: 'No budget limits configured; execution allowed.',
        status: 'ok',
        alertTriggered: false,
        currentSpendUsd: 0,
        effectiveLimitUsd: 0,
        remainingUsd: 0,
      };
    }

    const applicable: PersistedBudgetLimit[] = [];
    const orgLimit = limits.find((l) => l.agentId === null);
    if (orgLimit !== undefined) applicable.push(orgLimit);
    if (params.dto.agentId !== undefined) {
      const agentLimit = limits.find((l) => l.agentId === params.dto.agentId);
      if (agentLimit !== undefined) applicable.push(agentLimit);
    }

    if (applicable.length === 0) {
      return {
        allowed: true,
        inProgressAllowed: true,
        reason: 'No matching org or agent budget limits configured.',
        status: 'ok',
        alertTriggered: false,
        currentSpendUsd: 0,
        effectiveLimitUsd: 0,
        remainingUsd: 0,
      };
    }

    const additional = roundUsd4(params.dto.estimatedAdditionalCostUsd);
    const isInProgressStep =
      params.dto.operation !== 'new_execution' && params.dto.executionId !== undefined;
    let worstStatus: 'ok' | 'warning' | 'exceeded' = 'ok';
    let anyAlert = false;
    let primarySpend = 0;
    let primaryLimit = 0;
    let primaryRemaining = Number.POSITIVE_INFINITY;
    let blockedReason: string | undefined;

    for (const limit of applicable) {
      const status = await this.computeStatusForLimit(limit, additional);
      if (status.remainingUsd < primaryRemaining) {
        primaryRemaining = status.remainingUsd;
        primarySpend = status.currentSpendUsd;
        primaryLimit = status.effectiveLimitUsd;
      }
      if (status.status === 'exceeded') {
        worstStatus = 'exceeded';
        anyAlert = true;
        await this.dispatchWarningIfNeeded(limit, status, params.actorUserId, params.actorEmail);
        if (!isInProgressStep) {
          blockedReason = `${limit.agentId !== null ? `Agent "${limit.agentId}"` : 'Organization'} budget hard limit (${limit.hardLimitPct}%) reached: $${status.currentSpendUsd.toFixed(4)} / $${status.effectiveLimitUsd.toFixed(4)}.`;
        }
      } else if (status.status === 'warning') {
        if (worstStatus === 'ok') worstStatus = 'warning';
        anyAlert = true;
        await this.dispatchWarningIfNeeded(limit, status, params.actorUserId, params.actorEmail);
      }
    }

    const safeRemaining = Number.isFinite(primaryRemaining) ? roundUsd4(primaryRemaining) : 0;
    if (blockedReason !== undefined) {
      return {
        allowed: false,
        inProgressAllowed: true,
        reason: blockedReason,
        status: 'exceeded',
        alertTriggered: true,
        currentSpendUsd: roundUsd4(primarySpend),
        effectiveLimitUsd: roundUsd4(primaryLimit),
        remainingUsd: safeRemaining,
      };
    }

    return {
      allowed: true,
      inProgressAllowed: true,
      reason:
        isInProgressStep && worstStatus === 'exceeded'
          ? 'Hard budget exceeded, but in-progress execution is allowed to complete.'
          : worstStatus === 'warning'
            ? 'Warning: spend crossed 80% budget alert threshold.'
            : 'Within configured monthly budget.',
      status: worstStatus,
      alertTriggered: anyAlert,
      currentSpendUsd: roundUsd4(primarySpend),
      effectiveLimitUsd: roundUsd4(primaryLimit),
      remainingUsd: safeRemaining,
    };
  }

  async assertCanStartExecution(params: {
    readonly organizationId: string;
    readonly agentId?: string | null | undefined;
    readonly actorUserId?: string | undefined;
    readonly actorEmail?: string | undefined;
  }): Promise<BudgetCheckResponseDTO> {
    const check = await this.checkBudget({
      organizationId: params.organizationId,
      dto: {
        ...(params.agentId !== undefined && params.agentId !== null
          ? { agentId: params.agentId }
          : {}),
        operation: 'new_execution',
        estimatedAdditionalCostUsd: 0,
      },
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
    });

    if (!check.allowed) {
      await this.auditService?.recordSecurityEvent({
        organizationId: params.organizationId,
        actorUserId: params.actorUserId ?? null,
        actorEmail: params.actorEmail ?? null,
        action: 'BUDGET_HARD_LIMIT_BLOCKED',
        resource:
          params.agentId !== undefined && params.agentId !== null
            ? `agents/${params.agentId}`
            : 'executions',
        requiredPermission: 'executions:write',
        outcome: 'denied',
        reason: check.reason,
        ipAddress: null,
      });

      throw new HttpException(
        {
          statusCode: HttpStatus.PAYMENT_REQUIRED,
          error: 'Payment Required',
          message: check.reason,
          budget: check,
        },
        HttpStatus.PAYMENT_REQUIRED
      );
    }

    return check;
  }

  private async computeStatusForLimit(
    limit: PersistedBudgetLimit,
    additionalUsd = 0
  ): Promise<BudgetStatusResponseDTO> {
    const window = getBillingMonthWindow();
    const records = await this.costsStore.listCostRecordsScoped({
      organizationId: limit.organizationId,
      ...(limit.agentId !== null ? { agentId: limit.agentId } : {}),
      from: window.periodStart,
      to: window.periodEnd,
    });

    const currentSpend = roundUsd4(records.reduce((sum, r) => sum + r.total, 0));
    const carriedOver = limit.carryOver ? roundUsd4(limit.carriedOverBalanceUsd) : 0;
    const effectiveLimit = roundUsd4(limit.monthlyLimitUsd + carriedOver);
    const evaluatedSpend = roundUsd4(currentSpend + additionalUsd);
    const utilizationPct =
      effectiveLimit > 0 ? Number(((evaluatedSpend / effectiveLimit) * 100).toFixed(2)) : 0;
    const hardUsd = effectiveLimit * (limit.hardLimitPct / 100);
    const alertUsd = effectiveLimit * (limit.alertThresholdPct / 100);
    const status: 'ok' | 'warning' | 'exceeded' =
      evaluatedSpend >= hardUsd ? 'exceeded' : evaluatedSpend >= alertUsd ? 'warning' : 'ok';
    const remainingUsd = roundUsd4(Math.max(0, effectiveLimit - currentSpend));
    const projectedMonthlySpendUsd = roundUsd4(
      (currentSpend / window.elapsedDays) * window.daysInMonth
    );

    return {
      id: limit.id,
      organizationId: limit.organizationId,
      agentId: limit.agentId,
      monthlyLimitUsd: limit.monthlyLimitUsd,
      carriedOverBalanceUsd: carriedOver,
      effectiveLimitUsd: effectiveLimit,
      currentSpendUsd: currentSpend,
      remainingUsd,
      projectedMonthlySpendUsd,
      utilizationPct,
      alertThresholdPct: limit.alertThresholdPct,
      hardLimitPct: limit.hardLimitPct,
      carryOver: limit.carryOver,
      resetDayOfMonth: limit.resetDayOfMonth,
      periodMonth: window.periodMonth,
      status,
      alertTriggered: status !== 'ok',
    };
  }

  private async dispatchWarningIfNeeded(
    limit: PersistedBudgetLimit,
    status: BudgetStatusResponseDTO,
    actorUserId?: string,
    actorEmail?: string
  ): Promise<void> {
    if (limit.lastAlertSentPeriod === status.periodMonth) {
      return;
    }

    await this.costsStore.markBudgetAlertSentScoped(
      limit.organizationId,
      limit.id,
      status.periodMonth
    );

    const dispatchedAt = new Date().toISOString();
    const validWebhookUrl = parseHttpWebhookUrl(limit.webhookUrl);
    let deliveryStatus: 'delivered' | 'failed' | 'skipped' = 'skipped';
    let httpStatus: number | undefined;
    let deliveryError: string | undefined;

    if (validWebhookUrl !== null) {
      const webhookPayload = {
        event: 'budget_threshold_warning',
        organizationId: limit.organizationId,
        budgetId: limit.id,
        agentId: limit.agentId,
        periodMonth: status.periodMonth,
        status: status.status,
        utilizationPct: status.utilizationPct,
        currentSpendUsd: status.currentSpendUsd,
        effectiveLimitUsd: status.effectiveLimitUsd,
        dispatchedAt,
      };
      const fetchFn = this.fetchImpl ?? fetch;
      try {
        const response = await fetchFn(validWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(webhookPayload),
          signal: AbortSignal.timeout(DEFAULT_WEBHOOK_TIMEOUT_MS),
        });
        httpStatus = response.status;
        if (response.ok) {
          deliveryStatus = 'delivered';
        } else {
          deliveryStatus = 'failed';
          deliveryError = `HTTP ${response.status}`;
          this.logger.warn(
            `Budget warning webhook to ${validWebhookUrl} failed with HTTP ${response.status}`
          );
        }
      } catch (error: unknown) {
        deliveryStatus = 'failed';
        deliveryError = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Budget warning webhook to ${validWebhookUrl} threw error: ${deliveryError}`
        );
      }
    }

    const alert: DispatchedBudgetAlert = {
      organizationId: limit.organizationId,
      budgetId: limit.id,
      agentId: limit.agentId,
      periodMonth: status.periodMonth,
      utilizationPct: status.utilizationPct,
      currentSpendUsd: status.currentSpendUsd,
      effectiveLimitUsd: status.effectiveLimitUsd,
      webhookUrl: limit.webhookUrl,
      dispatchedAt,
      deliveryStatus,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(deliveryError !== undefined ? { deliveryError } : {}),
    };
    this.dispatchedAlerts.push(alert);

    const deliverySummary =
      validWebhookUrl === null
        ? 'webhook=unconfigured'
        : `webhook=${deliveryStatus}${httpStatus !== undefined ? `(${httpStatus})` : ''}`;

    await this.auditService?.recordSecurityEvent({
      organizationId: limit.organizationId,
      actorUserId: actorUserId ?? null,
      actorEmail: actorEmail ?? null,
      action: 'BUDGET_THRESHOLD_WARNING',
      resource: limit.agentId !== null ? `agents/${limit.agentId}/budget` : 'org/budget',
      requiredPermission: 'executions:write',
      outcome: 'allowed',
      reason: `Budget threshold alert (${status.utilizationPct}% utilized): $${status.currentSpendUsd.toFixed(4)} / $${status.effectiveLimitUsd.toFixed(4)} [${deliverySummary}]`,
      ipAddress: null,
    });
  }
}
