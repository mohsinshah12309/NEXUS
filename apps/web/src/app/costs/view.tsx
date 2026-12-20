/**
 * @nexus/web - Costs Route Page
 * Phase 39: Cost Estimation Dashboard Route
 */

import type {
  CostUiBudgetStatus,
  CostUiHistoryBucket,
  CostUiModelRate,
  CostUiProjection,
} from '../../components/costs/cost-types';
import { CostDashboard } from '../../components/costs/CostDashboard';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

const DEFAULT_MODELS: readonly CostUiModelRate[] = [
  {
    id: 'default-gpt-4o',
    modelName: 'gpt-4o',
    provider: 'openai',
    inputCostPer1kUsd: 0.0025,
    outputCostPer1kUsd: 0.01,
    requestCostUsd: 0,
    isLocal: false,
  },
  {
    id: 'default-claude-3-sonnet',
    modelName: 'claude-3-sonnet',
    provider: 'anthropic',
    inputCostPer1kUsd: 0.003,
    outputCostPer1kUsd: 0.015,
    requestCostUsd: 0,
    isLocal: false,
  },
  {
    id: 'default-llama3.1-8b',
    modelName: 'llama3.1:8b',
    provider: 'ollama',
    inputCostPer1kUsd: 0,
    outputCostPer1kUsd: 0,
    requestCostUsd: 0,
    isLocal: true,
  },
];

export interface CostsPageProps {
  readonly organizationName?: string | undefined;
  readonly totalCostUsd?: number | undefined;
  readonly granularity?: 'daily' | 'monthly' | undefined;
  readonly models?: readonly CostUiModelRate[] | undefined;
  readonly history?: readonly CostUiHistoryBucket[] | undefined;
  readonly projection?: CostUiProjection | undefined;
  readonly budgets?: readonly CostUiBudgetStatus[] | undefined;
}

export default function CostsPage({
  organizationName = 'NEXUS Organization',
  totalCostUsd = 0,
  granularity = 'daily',
  models = DEFAULT_MODELS,
  history = [],
  projection,
  budgets = [],
}: CostsPageProps): JSX.Element {
  return (
    <NexusNavShell currentRoute="costs" organizationName={organizationName}>
      <CostDashboard
        organizationName={organizationName}
        totalCostUsd={totalCostUsd}
        granularity={granularity}
        models={models}
        history={history}
        projection={projection}
        budgets={budgets}
      />
    </NexusNavShell>
  );
}
