/**
 * @nexus/web - Production Readiness Scorecard, Release Management & Versioning UI Types
 * Phases 45, 46 & 47
 */

export interface UiReadinessChecklistItem {
  readonly key: string;
  readonly label: string;
  readonly category: 'tests' | 'eval' | 'security' | 'ops';
  readonly passed: boolean;
  readonly statusLabel: 'passed' | 'failed' | 'verified' | 'pending' | 'configured' | 'missing';
  readonly weightPct: number;
  readonly earnedScore: number;
  readonly explanation: string;
}

export interface UiReadinessScorecard {
  readonly agentId: string;
  readonly agentName: string;
  readonly status: 'not_ready' | 'ready_for_staging' | 'production_ready';
  readonly readinessScore: number;
  readonly minimumScoreThreshold: number;
  readonly highRiskBlocked: boolean;
  readonly categoryScores: {
    readonly tests: number;
    readonly eval: number;
    readonly security: number;
    readonly ops: number;
  };
  readonly checklist: readonly UiReadinessChecklistItem[];
  readonly blockers: readonly string[];
}

export interface UiAgentReleaseItem {
  readonly id: string;
  readonly fromStatus: string;
  readonly toStatus: string;
  readonly versionNumber: number;
  readonly canaryPercentage: number;
  readonly canaryDurationMinutes: number;
  readonly summary: string;
  readonly promptChanged: boolean;
  readonly toolsAdded: readonly string[];
  readonly toolsRemoved: readonly string[];
  readonly reason: string;
  readonly promotedBy: string;
  readonly approvedBy: string | null;
  readonly isRollback: boolean;
  readonly createdAt: string;
}

export interface UiAgentVersionItem {
  readonly id: string;
  readonly versionNumber: number;
  readonly status: string;
  readonly modelName: string;
  readonly prompt: string;
  readonly toolPermissions: readonly string[];
  readonly passRate?: number | undefined;
  readonly createdAt: string;
}
