/**
 * @nexus/api - Abstract Canary Deployment Store
 * Phase 48: Canary traffic configuration, telemetry aggregation & lifecycle persistence
 */

import type {
  CanaryCohortMetrics,
  CanaryStatus,
  CanarySuccessCriteria,
} from '@nexus/shared';

export interface CanaryDeploymentRecord {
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
  readonly createdBy: string;
  readonly updatedAt: Date;
}

export abstract class CanaryStore {
  abstract createCanaryScoped(input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly baselineVersionNumber: number;
    readonly canaryVersionNumber: number;
    readonly percentage: number;
    readonly durationMinutes: number;
    readonly successCriteria: CanarySuccessCriteria;
    readonly createdBy: string;
  }): Promise<CanaryDeploymentRecord>;

  abstract findActiveCanaryScoped(
    organizationId: string,
    agentId: string
  ): Promise<CanaryDeploymentRecord | undefined>;

  abstract listCanaryHistoryScoped(
    organizationId: string,
    agentId: string
  ): Promise<readonly CanaryDeploymentRecord[]>;

  abstract updateCanaryMetricsScoped(input: {
    readonly organizationId: string;
    readonly canaryId: string;
    readonly baselineMetrics: CanaryCohortMetrics;
    readonly canaryMetrics: CanaryCohortMetrics;
  }): Promise<CanaryDeploymentRecord | undefined>;

  abstract finalizeCanaryScoped(input: {
    readonly organizationId: string;
    readonly canaryId: string;
    readonly status: Exclude<CanaryStatus, 'active'>;
    readonly decisionReason: string;
    readonly percentage?: number | undefined;
  }): Promise<CanaryDeploymentRecord | undefined>;
}
