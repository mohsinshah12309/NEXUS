/**
 * @nexus/shared - Policy-as-Code Domain Types
 * Phase 28: Deterministic Organization Policies & Evaluation Result
 */

import type { ToolRiskLevel } from './tool';

export const POLICY_EFFECTS = ['allow', 'deny', 'require-approval'] as const;
export type PolicyRuleEffect = (typeof POLICY_EFFECTS)[number];

export interface PolicyRuleCondition {
  readonly action?: string | undefined;
  readonly actionPrefix?: string | undefined;
  readonly resourceContains?: string | undefined;
  readonly environment?: 'staging' | 'production' | undefined;
  readonly riskLevel?: ToolRiskLevel | undefined;
  readonly budgetExceeded?: boolean | undefined;
}

export interface PolicyRuleDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly effect: PolicyRuleEffect;
  readonly priority: number;
  readonly condition: PolicyRuleCondition;
}

export interface PolicyEvaluationResult {
  readonly allowed: boolean;
  readonly reason: string;
  readonly requiresApproval: boolean;
  readonly matchedPolicyId: string;
  readonly evaluationDurationMs: number;
}
