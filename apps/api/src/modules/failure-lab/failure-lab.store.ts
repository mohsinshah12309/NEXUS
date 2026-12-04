/**
 * @nexus/api - Abstract Failure Lab Store
 * Phase 54: Persists chaos injection experiment results & recovery telemetry
 */

import type { ChaosEnvironment, ChaosScenario } from '@nexus/shared';

export interface ChaosExperimentRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly targetAgentId: string;
  readonly scenario: ChaosScenario;
  readonly environment: ChaosEnvironment;
  readonly probability: number;
  readonly durationSeconds: number;
  readonly injectedCount: number;
  readonly handledCount: number;
  readonly recoveryTimeMs: number;
  readonly resilienceScorePct: number;
  readonly systemResponse: string;
  readonly createdBy: string;
  readonly createdAt: Date;
}

export abstract class FailureLabStore {
  abstract createExperimentScoped(input: {
    readonly organizationId: string;
    readonly targetAgentId: string;
    readonly scenario: ChaosScenario;
    readonly environment: ChaosEnvironment;
    readonly probability: number;
    readonly durationSeconds: number;
    readonly injectedCount: number;
    readonly handledCount: number;
    readonly recoveryTimeMs: number;
    readonly resilienceScorePct: number;
    readonly systemResponse: string;
    readonly createdBy: string;
  }): Promise<ChaosExperimentRecord>;

  abstract listExperimentsScoped(organizationId: string): Promise<readonly ChaosExperimentRecord[]>;
}
