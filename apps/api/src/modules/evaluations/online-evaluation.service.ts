/**
 * @nexus/api - Online Evaluation & Weekly Drift Detection Service
 * Phase 44: 10% Sampling, Baseline Comparison, >5pp Alert Email/Audit & Auto-Pause
 */

import { Injectable, Optional } from '@nestjs/common';

import type {
  ConfigureDriftMonitorRequestDTO,
  EvaluateOnlineExecutionRequestDTO,
  OnlineDriftReportResponseDTO,
} from '@nexus/contracts';
import {
  DEFAULT_DRIFT_DROP_THRESHOLD,
  DEFAULT_ONLINE_SAMPLE_RATE,
  buildDriftTrends,
  detectWeeklyDrift,
  evaluateOnlineAgainstBaseline,
  shouldSampleExecution,
} from '@nexus/evaluations';

import { AuditService } from '../audit/audit.service';

import { EvaluationsStore } from './evaluations.store';

export interface DispatchedDriftAlert {
  readonly organizationId: string;
  readonly agentId: string;
  readonly alertEmail: string | null;
  readonly taskSuccessDelta: number;
  readonly alertMessage: string;
  readonly agentAutoPaused: boolean;
  readonly dispatchedAt: string;
}

@Injectable()
export class OnlineEvaluationService {
  readonly dispatchedAlerts: DispatchedDriftAlert[] = [];

  constructor(
    private readonly evaluationsStore: EvaluationsStore,
    @Optional() private readonly auditService?: AuditService
  ) {}

  async configureDriftMonitor(params: {
    readonly organizationId: string;
    readonly dto: ConfigureDriftMonitorRequestDTO;
  }): Promise<OnlineDriftReportResponseDTO> {
    await this.evaluationsStore.upsertDriftConfigScoped({
      organizationId: params.organizationId,
      agentId: params.dto.agentId,
      sampleRate: params.dto.sampleRate,
      dropThresholdPct: params.dto.dropThresholdPct,
      autoPauseOnDrift: params.dto.autoPauseOnDrift,
      alertEmail: params.dto.alertEmail ?? null,
    });
    return this.getDriftReport(params.organizationId, params.dto.agentId);
  }

  async evaluateExecutionSample(params: {
    readonly organizationId: string;
    readonly dto: EvaluateOnlineExecutionRequestDTO;
    readonly actorUserId?: string | undefined;
    readonly actorEmail?: string | undefined;
  }): Promise<{
    readonly sampled: boolean;
    readonly report: OnlineDriftReportResponseDTO;
  }> {
    const config = await this.evaluationsStore.getDriftConfigScoped(
      params.organizationId,
      params.dto.agentId
    );
    const sampleRate = config?.sampleRate ?? DEFAULT_ONLINE_SAMPLE_RATE;
    const sampled =
      params.dto.forceSample || shouldSampleExecution(params.dto.executionId, sampleRate);

    if (sampled) {
      const sample = evaluateOnlineAgainstBaseline({
        executionId: params.dto.executionId,
        agentId: params.dto.agentId,
        actualOutput: params.dto.actualOutput,
        humanBaselineOutput: params.dto.humanBaselineOutput,
        toolsCalled: params.dto.toolsCalled,
        expectedTools: params.dto.expectedTools,
        policyCompliant: params.dto.policyCompliant,
        latencyMs: params.dto.latencyMs,
        costUsd: params.dto.costUsd,
        evaluatedAt:
          params.dto.evaluatedAt !== undefined ? new Date(params.dto.evaluatedAt) : new Date(),
      });

      await this.evaluationsStore.insertOnlineEvaluationScoped({
        organizationId: params.organizationId,
        executionId: sample.executionId,
        agentId: sample.agentId,
        taskCompleted: sample.taskCompleted,
        toolAccuracy: sample.toolAccuracy,
        policyCompliant: sample.policyCompliance,
        latencyMs: sample.latencyMs,
        costUsd: sample.costUsd,
        evaluatedAt: sample.evaluatedAt,
      });
    }

    const report = await this.getDriftReport(params.organizationId, params.dto.agentId, {
      dispatchAlertOnDrift: sampled,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
    });
    return { sampled, report };
  }

  async getDriftReport(
    organizationId: string,
    agentId: string,
    options: {
      readonly dispatchAlertOnDrift?: boolean | undefined;
      readonly actorUserId?: string | undefined;
      readonly actorEmail?: string | undefined;
      readonly now?: Date | undefined;
    } = {}
  ): Promise<OnlineDriftReportResponseDTO> {
    const config = await this.evaluationsStore.getDriftConfigScoped(organizationId, agentId);
    const sampleRate = config?.sampleRate ?? DEFAULT_ONLINE_SAMPLE_RATE;
    const thresholdDrop = config?.dropThresholdPct ?? DEFAULT_DRIFT_DROP_THRESHOLD;
    const autoPauseOnDrift = config?.autoPauseOnDrift ?? false;
    let paused = config?.paused ?? false;

    const twoWeeksAgo = new Date((options.now ?? new Date()).getTime() - 14 * 86_400_000);
    const persistedSamples = await this.evaluationsStore.listOnlineEvaluationsScoped(
      organizationId,
      agentId,
      twoWeeksAgo
    );

    const domainSamples = persistedSamples.map((s) => ({
      executionId: s.executionId,
      agentId: s.agentId,
      taskCompleted: s.taskCompleted,
      toolAccuracy: s.toolAccuracy,
      policyCompliance: s.policyCompliant,
      latencyMs: s.latencyMs,
      costUsd: s.costUsd,
      evaluatedAt: s.evaluatedAt,
    }));

    const drift = detectWeeklyDrift({
      agentId,
      samples: domainSamples,
      now: options.now,
      alertThresholdDrop: thresholdDrop,
    });
    const trends = buildDriftTrends(domainSamples);

    if (
      options.dispatchAlertOnDrift === true &&
      drift.driftAlertTriggered &&
      drift.alertMessage !== null
    ) {
      if (autoPauseOnDrift && !paused) {
        await this.evaluationsStore.setAgentDriftPausedScoped(organizationId, agentId, true);
        paused = true;
      }

      this.dispatchedAlerts.push({
        organizationId,
        agentId,
        alertEmail: config?.alertEmail ?? null,
        taskSuccessDelta: drift.taskSuccessDelta,
        alertMessage: drift.alertMessage,
        agentAutoPaused: paused,
        dispatchedAt: new Date().toISOString(),
      });

      await this.auditService?.recordSecurityEvent({
        organizationId,
        actorUserId: options.actorUserId ?? null,
        actorEmail: options.actorEmail ?? config?.alertEmail ?? null,
        action: paused ? 'AGENT_AUTO_PAUSED_ON_DRIFT' : 'ONLINE_EVAL_DRIFT_ALERT',
        resource: `agents/${agentId}/drift`,
        requiredPermission: 'agents:write',
        outcome: 'allowed',
        reason: drift.alertMessage,
        ipAddress: null,
      });
    }

    return {
      organizationId,
      agentId,
      paused,
      autoPauseOnDrift,
      sampleRate,
      currentWeek: drift.currentWeek,
      previousWeek: drift.previousWeek,
      taskSuccessDelta: drift.taskSuccessDelta,
      toolAccuracyDelta: drift.toolAccuracyDelta,
      policyComplianceDelta: drift.policyComplianceDelta,
      latencyDeltaMs: drift.latencyDeltaMs,
      costDeltaUsd: drift.costDeltaUsd,
      driftAlertTriggered: drift.driftAlertTriggered,
      alertMessage: drift.alertMessage,
      trends: [...trends],
    };
  }
}
