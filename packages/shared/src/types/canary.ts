/**
 * @nexus/shared - Canary Deployment Domain Types & Deterministic Routing/Health Evaluators
 * Phase 48: Gradual rollout of agent versions with error/latency/cost comparison & auto-rollback
 */

export type CanaryStatus = 'active' | 'promoted' | 'rolled_back' | 'cancelled';

export interface CanarySuccessCriteria {
  readonly maxErrorRatePct: number;
  readonly maxLatencyDeltaMs: number;
  readonly maxCostDeltaUsd: number;
  readonly minSamples: number;
}

export interface CanaryCohortMetrics {
  readonly sampleCount: number;
  readonly errorCount: number;
  readonly errorRatePct: number;
  readonly avgLatencyMs: number;
  readonly avgCostUsd: number;
}

export interface CanaryDeployment {
  readonly id: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly baselineVersionNumber: number;
  readonly canaryVersionNumber: number;
  readonly percentage: number;
  readonly durationMinutes: number;
  readonly successCriteria: CanarySuccessCriteria;
  readonly baselineMetrics: CanaryCohortMetrics;
  readonly canaryMetrics: CanaryCohortMetrics;
  readonly status: CanaryStatus;
  readonly decisionReason: string | null;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
}

export interface CanaryEvaluationOutcome {
  readonly action: 'continue' | 'auto_promote' | 'auto_rollback';
  readonly reasons: readonly string[];
  readonly elapsedMinutes: number;
  readonly errorRateBreached: boolean;
  readonly latencyBreached: boolean;
  readonly costBreached: boolean;
}

export function createEmptyCanaryMetrics(): CanaryCohortMetrics {
  return {
    sampleCount: 0,
    errorCount: 0,
    errorRatePct: 0,
    avgLatencyMs: 0,
    avgCostUsd: 0,
  };
}

export function appendCanarySample(
  current: CanaryCohortMetrics,
  sample: {
    readonly isError: boolean;
    readonly latencyMs: number;
    readonly costUsd: number;
  }
): CanaryCohortMetrics {
  const nextCount = current.sampleCount + 1;
  const nextErrors = current.errorCount + (sample.isError ? 1 : 0);
  const nextErrorRatePct = Number(((nextErrors / nextCount) * 100).toFixed(2));
  const nextAvgLatency = Number(
    (
      (current.avgLatencyMs * current.sampleCount + Math.max(0, sample.latencyMs)) /
      nextCount
    ).toFixed(2)
  );
  const nextAvgCost = Number(
    ((current.avgCostUsd * current.sampleCount + Math.max(0, sample.costUsd)) / nextCount).toFixed(
      4
    )
  );

  return {
    sampleCount: nextCount,
    errorCount: nextErrors,
    errorRatePct: nextErrorRatePct,
    avgLatencyMs: nextAvgLatency,
    avgCostUsd: nextAvgCost,
  };
}

/**
 * Deterministic 0-99 FNV-1a bucket assignment for routing traffic percentage-based to canary vs baseline.
 */
export function selectCanaryCohort(routingKey: string, percentage: number): 'canary' | 'baseline' {
  const clamped = Math.min(Math.max(Math.round(percentage), 0), 100);
  if (clamped === 0) return 'baseline';
  if (clamped === 100) return 'canary';

  let hash = 2166136261;
  for (let i = 0; i < routingKey.length; i += 1) {
    hash ^= routingKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bucket = (hash >>> 0) % 100;
  return bucket < clamped ? 'canary' : 'baseline';
}

/**
 * Evaluate live canary metrics against baseline & success criteria.
 * Triggers immediate auto-rollback if errorRate > threshold (once >= 1 sample recorded and error count breaches criteria),
 * or auto-promote once elapsed duration >= durationMinutes and minSamples are healthy.
 */
export function evaluateCanaryHealth(
  canary: CanaryDeployment,
  now: Date = new Date()
): CanaryEvaluationOutcome {
  const elapsedMinutes = Math.max(
    0,
    Number(((now.getTime() - canary.startedAt.getTime()) / 60000).toFixed(2))
  );

  if (canary.status !== 'active') {
    return {
      action: canary.status === 'promoted' ? 'auto_promote' : 'auto_rollback',
      reasons: [canary.decisionReason ?? `Canary already ${canary.status}`],
      elapsedMinutes,
      errorRateBreached: false,
      latencyBreached: false,
      costBreached: false,
    };
  }

  const reasons: string[] = [];
  const { successCriteria, canaryMetrics, baselineMetrics } = canary;

  const hasEnoughForErrorCheck =
    canaryMetrics.sampleCount >= Math.min(3, successCriteria.minSamples);
  const errorRateBreached =
    hasEnoughForErrorCheck && canaryMetrics.errorRatePct > successCriteria.maxErrorRatePct;
  if (errorRateBreached) {
    reasons.push(
      `Canary error rate ${canaryMetrics.errorRatePct.toFixed(2)}% exceeds threshold ${successCriteria.maxErrorRatePct.toFixed(2)}%`
    );
  }

  const latencyDelta =
    baselineMetrics.sampleCount > 0 ? canaryMetrics.avgLatencyMs - baselineMetrics.avgLatencyMs : 0;
  const latencyBreached =
    canaryMetrics.sampleCount >= successCriteria.minSamples &&
    baselineMetrics.sampleCount > 0 &&
    latencyDelta > successCriteria.maxLatencyDeltaMs;
  if (latencyBreached) {
    reasons.push(
      `Canary latency delta +${latencyDelta.toFixed(1)}ms exceeds threshold +${successCriteria.maxLatencyDeltaMs}ms`
    );
  }

  const costDelta =
    baselineMetrics.sampleCount > 0 ? canaryMetrics.avgCostUsd - baselineMetrics.avgCostUsd : 0;
  const costBreached =
    canaryMetrics.sampleCount >= successCriteria.minSamples &&
    baselineMetrics.sampleCount > 0 &&
    costDelta > successCriteria.maxCostDeltaUsd;
  if (costBreached) {
    reasons.push(
      `Canary cost delta +$${costDelta.toFixed(4)} exceeds threshold +$${successCriteria.maxCostDeltaUsd.toFixed(4)}`
    );
  }

  if (errorRateBreached || latencyBreached || costBreached) {
    return {
      action: 'auto_rollback',
      reasons,
      elapsedMinutes,
      errorRateBreached,
      latencyBreached,
      costBreached,
    };
  }

  if (
    elapsedMinutes >= canary.durationMinutes &&
    canaryMetrics.sampleCount >= successCriteria.minSamples
  ) {
    return {
      action: 'auto_promote',
      reasons: [
        `Elapsed ${elapsedMinutes}m >= ${canary.durationMinutes}m with ${canaryMetrics.sampleCount} healthy canary samples`,
      ],
      elapsedMinutes,
      errorRateBreached: false,
      latencyBreached: false,
      costBreached: false,
    };
  }

  reasons.push(
    `Monitoring (${canaryMetrics.sampleCount}/${successCriteria.minSamples} samples, ${elapsedMinutes}/${canary.durationMinutes}m elapsed)`
  );
  return {
    action: 'continue',
    reasons,
    elapsedMinutes,
    errorRateBreached: false,
    latencyBreached: false,
    costBreached: false,
  };
}
