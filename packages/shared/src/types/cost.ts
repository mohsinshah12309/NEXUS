/**
 * @nexus/shared - Cost Governance & Budget Domain Types
 * Phase 6: Shared TypeScript Types Package
 */

import type { AgentId, BudgetLimitId, ExecutionId, OrganizationId } from './common';

export interface CostRecord {
  readonly executionId: ExecutionId;
  readonly organizationId?: OrganizationId;
  readonly llmCost: number;
  readonly toolCost: number;
  readonly infrastructureCost: number;
  readonly total: number;
  readonly currency: 'USD';
}

export interface BudgetLimit {
  readonly id: BudgetLimitId | string;
  readonly organizationId: OrganizationId;
  readonly agentId?: AgentId;
  readonly monthlyLimitUsd: number;
  readonly currentSpendUsd: number;
  readonly alertThresholdPct: number;
  readonly hardLimitPct: number;
  readonly carryOver: boolean;
  readonly resetDayOfMonth: number;
}
