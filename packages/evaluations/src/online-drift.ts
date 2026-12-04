/**
 * @nexus/evaluations - Online Evaluation & Weekly Drift Detection Engine
 * Phase 44: 10% Sampling, Baseline Comparison, >5pp Task Success Drop Alert & Trend Metrics
 */

import crypto from 'node:crypto';

import { computeFuzzySimilarity, computeToolAccuracy } from './evaluator';

export const DEFAULT_ONLINE_SAMPLE_RATE = 0.1;
export const DEFAULT_DRIFT_DROP_THRESHOLD = 0.05; // 5 percentage points

export interface OnlineEvaluationMetricsSample {
  readonly executionId: string;
  readonly agentId: string;
  readonly taskCompleted: boolean;
  readonly toolAccuracy: number;
  readonly policyCompliance: boolean;
  readonly latencyMs: number;
  readonly costUsd: number;
  readonly evaluatedAt: Date;
}

export interface WindowMetricAggregate {
  readonly sampleCount: number;
  readonly taskCompletionRate: number;
  readonly averageToolAccuracy: number;
  readonly policyComplianceRate: number;
  readonly averageLatencyMs: number;
  readonly averageCostUsd: number;
}

export interface DriftDetectionResult {
  readonly agentId: string;
  readonly currentWeek: WindowMetricAggregate;
  readonly previousWeek: WindowMetricAggregate;
  readonly taskSuccessDelta: number;
  readonly toolAccuracyDelta: number;
  readonly policyComplianceDelta: number;
  readonly latencyDeltaMs: number;
  readonly costDeltaUsd: number;
  readonly driftAlertTriggered: boolean;
  readonly alertThresholdDrop: number;
  readonly alertMessage: string | null;
}

export interface DriftTrendPoint {
  readonly period: string;
  readonly sampleCount: number;
  readonly taskCompletionRate: number;
  readonly toolAccuracy: number;
  readonly policyComplianceRate: number;
  readonly averageLatencyMs: number;
  readonly averageCostUsd: number;
}

export function shouldSampleExecution(
  executionId: string,
  sampleRate: number = DEFAULT_ONLINE_SAMPLE_RATE
): boolean {
  if (sampleRate <= 0) {
    return false;
  }
  if (sampleRate >= 1) {
    return true;
  }
  const digest = crypto.createHash('sha256').update(executionId).digest();
  const bucket = digest.readUInt32BE(0) % 10_000;
  return bucket < Math.round(sampleRate * 10_000);
}

export function evaluateOnlineAgainstBaseline(input: {
  readonly executionId: string;
  readonly agentId: string;
  readonly actualOutput: unknown;
  readonly humanBaselineOutput: unknown;
  readonly toolsCalled: readonly string[];
  readonly expectedTools: readonly string[];
  readonly policyCompliant: boolean;
  readonly latencyMs: number;
  readonly costUsd: number;
  readonly evaluatedAt?: Date | undefined;
}): OnlineEvaluationMetricsSample {
  const similarity = computeFuzzySimilarity(input.humanBaselineOutput, input.actualOutput);
  const toolAccuracy = computeToolAccuracy(input.expectedTools, input.toolsCalled);
  const taskCompleted = similarity >= 0.65 && input.policyCompliant && toolAccuracy >= 0.75;

  return {
    executionId: input.executionId,
    agentId: input.agentId,
    taskCompleted,
    toolAccuracy,
    policyCompliance: input.policyCompliant,
    latencyMs: Math.max(0, Math.round(input.latencyMs)),
    costUsd: Number(Math.max(0, input.costUsd).toFixed(4)),
    evaluatedAt: input.evaluatedAt ?? new Date(),
  };
}

export function aggregateOnlineWindow(
  samples: readonly OnlineEvaluationMetricsSample[]
): WindowMetricAggregate {
  const count = samples.length;
  if (count === 0) {
    return {
      sampleCount: 0,
      taskCompletionRate: 0,
      averageToolAccuracy: 0,
      policyComplianceRate: 0,
      averageLatencyMs: 0,
      averageCostUsd: 0,
    };
  }

  const completed = samples.filter((s) => s.taskCompleted).length;
  const compliant = samples.filter((s) => s.policyCompliance).length;
  const toolSum = samples.reduce((sum, s) => sum + s.toolAccuracy, 0);
  const latencySum = samples.reduce((sum, s) => sum + s.latencyMs, 0);
  const costSum = samples.reduce((sum, s) => sum + s.costUsd, 0);

  return {
    sampleCount: count,
    taskCompletionRate: Number((completed / count).toFixed(4)),
    averageToolAccuracy: Number((toolSum / count).toFixed(4)),
    policyComplianceRate: Number((compliant / count).toFixed(4)),
    averageLatencyMs: Math.round(latencySum / count),
    averageCostUsd: Number((costSum / count).toFixed(4)),
  };
}

export function detectWeeklyDrift(params: {
  readonly agentId: string;
  readonly samples: readonly OnlineEvaluationMetricsSample[];
  readonly now?: Date | undefined;
  readonly alertThresholdDrop?: number | undefined;
}): DriftDetectionResult {
  const nowMs = (params.now ?? new Date()).getTime();
  const oneWeekMs = 7 * 24 * 60 * 60 * 1000;
  const currentStart = nowMs - oneWeekMs;
  const previousStart = nowMs - 2 * oneWeekMs;

  const currentSamples = params.samples.filter((s) => {
    const t = s.evaluatedAt.getTime();
    return t >= currentStart && t <= nowMs;
  });
  const previousSamples = params.samples.filter((s) => {
    const t = s.evaluatedAt.getTime();
    return t >= previousStart && t < currentStart;
  });

  const currentWeek = aggregateOnlineWindow(currentSamples);
  const previousWeek = aggregateOnlineWindow(previousSamples);
  const alertThresholdDrop = params.alertThresholdDrop ?? DEFAULT_DRIFT_DROP_THRESHOLD;

  const taskSuccessDelta = Number(
    (currentWeek.taskCompletionRate - previousWeek.taskCompletionRate).toFixed(4)
  );
  const toolAccuracyDelta = Number(
    (currentWeek.averageToolAccuracy - previousWeek.averageToolAccuracy).toFixed(4)
  );
  const policyComplianceDelta = Number(
    (currentWeek.policyComplianceRate - previousWeek.policyComplianceRate).toFixed(4)
  );
  const latencyDeltaMs = currentWeek.averageLatencyMs - previousWeek.averageLatencyMs;
  const costDeltaUsd = Number(
    (currentWeek.averageCostUsd - previousWeek.averageCostUsd).toFixed(4)
  );

  const hasBothWindows = previousWeek.sampleCount > 0 && currentWeek.sampleCount > 0;
  const droppedMoreThanThreshold = hasBothWindows && -taskSuccessDelta > alertThresholdDrop;

  return {
    agentId: params.agentId,
    currentWeek,
    previousWeek,
    taskSuccessDelta,
    toolAccuracyDelta,
    policyComplianceDelta,
    latencyDeltaMs,
    costDeltaUsd,
    driftAlertTriggered: droppedMoreThanThreshold,
    alertThresholdDrop,
    alertMessage: droppedMoreThanThreshold
      ? `Task completion dropped ${Math.abs(taskSuccessDelta * 100).toFixed(2)} percentage points week-over-week (threshold >${(alertThresholdDrop * 100).toFixed(0)}pp).`
      : null,
  };
}

export function buildDriftTrends(
  samples: readonly OnlineEvaluationMetricsSample[]
): readonly DriftTrendPoint[] {
  const byDay = new Map<string, OnlineEvaluationMetricsSample[]>();
  for (const s of samples) {
    const day = s.evaluatedAt.toISOString().slice(0, 10);
    const list = byDay.get(day) ?? [];
    list.push(s);
    byDay.set(day, list);
  }

  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, daySamples]) => {
      const agg = aggregateOnlineWindow(daySamples);
      return {
        period,
        sampleCount: agg.sampleCount,
        taskCompletionRate: agg.taskCompletionRate,
        toolAccuracy: agg.averageToolAccuracy,
        policyComplianceRate: agg.policyComplianceRate,
        averageLatencyMs: agg.averageLatencyMs,
        averageCostUsd: agg.averageCostUsd,
      };
    });
}
