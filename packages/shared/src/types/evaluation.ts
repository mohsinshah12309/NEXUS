/**
 * @nexus/shared - Evaluation Framework Domain Types
 * Phase 6: Shared TypeScript Types Package
 */

import type {
  AgentVersionId,
  EvaluationCaseId,
  EvaluationRunId,
  OrganizationId,
  WorkflowId,
} from './common';
import type { ToolRiskLevel } from './tool';

export type EvaluationRunStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface EvaluationCase {
  readonly id: EvaluationCaseId | string;
  readonly organizationId?: OrganizationId | undefined;
  readonly workflowId: WorkflowId | string;
  readonly input: unknown;
  readonly expectedOutput: unknown;
  readonly expectedTools: readonly string[];
  readonly riskLevel: ToolRiskLevel;
  readonly tags: readonly string[];
}

export interface EvaluationResult {
  readonly caseId: EvaluationCaseId | string;
  readonly passed: boolean;
  readonly actualOutput: unknown;
  readonly expectedOutput: unknown;
  readonly toolAccuracy: number;
  readonly policyCompliance: boolean;
  readonly durationMs: number;
  readonly costUsd: number;
}

export interface EvaluationRun {
  readonly id: EvaluationRunId | string;
  readonly organizationId: OrganizationId;
  readonly agentVersionId: AgentVersionId | string;
  readonly status: EvaluationRunStatus;
  readonly caseIds: readonly (EvaluationCaseId | string)[];
  readonly results: readonly EvaluationResult[];
  readonly passRate: number;
  readonly startedAt: Date;
  readonly completedAt?: Date;
}
