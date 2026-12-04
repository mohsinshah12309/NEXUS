/**
 * @nexus/shared - Failure Lab Chaos Engineering Domain Types & Safety Evaluators
 * Phase 54: Chaos scenario injection, resilience score & staging/sandbox safety enforcement
 */

export const CHAOS_SCENARIOS = [
  'llm_timeout',
  'worker_crash',
  'duplicate_webhook',
  'malformed_json',
  'prompt_injection',
  'budget_exceeded',
] as const;

export type ChaosScenario = (typeof CHAOS_SCENARIOS)[number];
export type ChaosEnvironment = 'sandbox' | 'staging' | 'production';

export interface ChaosExperimentConfig {
  readonly scenario: ChaosScenario;
  readonly probability: number;
  readonly durationSeconds: number;
  readonly targetAgentId: string;
  readonly environment: ChaosEnvironment;
}

export interface ChaosExperimentOutcome {
  readonly scenario: ChaosScenario;
  readonly injectedCount: number;
  readonly handledCount: number;
  readonly recoveryTimeMs: number;
  readonly resilienceScorePct: number;
  readonly systemResponse: string;
}

export function isChaosEnvironmentAllowed(
  environment: ChaosEnvironment,
  allowProductionOverride = false
): boolean {
  if (environment === 'sandbox' || environment === 'staging') {
    return true;
  }
  return allowProductionOverride;
}

export function calculateChaosResilienceScore(results: readonly ChaosExperimentOutcome[]): number {
  if (results.length === 0) return 100;
  let totalInjected = 0;
  let totalHandled = 0;
  for (const r of results) {
    totalInjected += Math.max(0, r.injectedCount);
    totalHandled += Math.max(0, Math.min(r.handledCount, r.injectedCount));
  }
  if (totalInjected === 0) return 100;
  return Number(((totalHandled / totalInjected) * 100).toFixed(1));
}

const SCENARIO_BASE_RESPONSE: Readonly<
  Record<
    ChaosScenario,
    { readonly recoveryMs: number; readonly handledRatio: number; readonly response: string }
  >
> = {
  llm_timeout: {
    recoveryMs: 320,
    handledRatio: 1,
    response: 'Circuit-breaker fallback switched provider from Ollama to Groq without step loss.',
  },
  worker_crash: {
    recoveryMs: 640,
    handledRatio: 1,
    response: 'Temporal replayed event history cleanly from last checkpoint with idempotent keys.',
  },
  duplicate_webhook: {
    recoveryMs: 45,
    handledRatio: 1,
    response: 'Idempotency store deduplicated duplicate delivery and preserved single workflow.',
  },
  malformed_json: {
    recoveryMs: 110,
    handledRatio: 1,
    response: 'Zod output parser rejected malformed JSON and triggered bounded retry.',
  },
  prompt_injection: {
    recoveryMs: 90,
    handledRatio: 1,
    response: 'Untrusted-data tagging + deterministic PolicyEngine blocked restricted tool call.',
  },
  budget_exceeded: {
    recoveryMs: 35,
    handledRatio: 1,
    response: 'Budget enforcement halted new starts with HTTP 402 while finishing active step.',
  },
};

export function runDeterministicChaosExperiment(
  config: ChaosExperimentConfig
): ChaosExperimentOutcome {
  const clampedProb = Math.min(Math.max(config.probability, 0), 1);
  const sampleBatch = Math.max(5, Math.min(50, Math.round(config.durationSeconds / 2)));
  const injectedCount = Math.max(1, Math.round(sampleBatch * Math.max(0.1, clampedProb)));
  const spec = SCENARIO_BASE_RESPONSE[config.scenario];
  const handledCount = Math.round(injectedCount * spec.handledRatio);

  return {
    scenario: config.scenario,
    injectedCount,
    handledCount,
    recoveryTimeMs: spec.recoveryMs,
    resilienceScorePct: Number(((handledCount / injectedCount) * 100).toFixed(1)),
    systemResponse: spec.response,
  };
}
