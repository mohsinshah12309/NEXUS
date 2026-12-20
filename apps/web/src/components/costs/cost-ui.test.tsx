import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import CostsPage from '../../app/costs/page';

import { CostDashboard } from './CostDashboard';

describe('Phase 39 Cost Estimation UI unit tests', () => {
  it('renders gpt-4o, claude-3-sonnet, llama3.1:8b ($0 local), USD 4-decimal history & step projection', () => {
    const html = renderToStaticMarkup(
      <CostDashboard
        organizationName="Acme SRE"
        totalCostUsd={0.0425}
        granularity="daily"
        models={[
          {
            id: 'm1',
            modelName: 'gpt-4o',
            provider: 'openai',
            inputCostPer1kUsd: 0.0025,
            outputCostPer1kUsd: 0.01,
            requestCostUsd: 0,
            isLocal: false,
          },
          {
            id: 'm2',
            modelName: 'llama3.1:8b',
            provider: 'ollama',
            inputCostPer1kUsd: 0,
            outputCostPer1kUsd: 0,
            requestCostUsd: 0,
            isLocal: true,
          },
        ]}
        history={[
          {
            period: '2026-12-04',
            executionCount: 3,
            llmCost: 0.03,
            toolCost: 0.01,
            infrastructureCost: 0.0025,
            totalCost: 0.0425,
            totalTokens: 8200,
          },
        ]}
        projection={{
          completedSteps: 2,
          totalPlannedSteps: 5,
          remainingSteps: 3,
          spentSoFarUsd: 0.02,
          estimatedRemainingUsd: 0.03,
          projectedTotalUsd: 0.05,
        }}
      />
    );

    expect(html).toContain('<h1>Costs</h1><small>Acme SRE</small>');
    expect(html).toContain('$0.0425 USD');
    expect(html).toContain('Local ($0.0000)');
    expect(html).toContain('Projected Total: <strong>$0.0500</strong>');

    const withBudgets = renderToStaticMarkup(
      <CostDashboard
        organizationName="Acme SRE"
        totalCostUsd={1.0}
        granularity="monthly"
        models={[]}
        history={[]}
        budgets={[
          {
            id: 'b1',
            agentId: null,
            monthlyLimitUsd: 1,
            effectiveLimitUsd: 1,
            currentSpendUsd: 1,
            remainingUsd: 0,
            projectedMonthlySpendUsd: 2.5,
            utilizationPct: 100,
            carryOver: false,
            resetDayOfMonth: 1,
            periodMonth: '2026-12',
            status: 'exceeded',
            alertTriggered: true,
          },
        ]}
      />
    );
    expect(withBudgets).toContain('Hard Budget Limit Reached: 1 scope(s) at 100%');
    expect(withBudgets).toContain('$2.5000');

    const defaultPage = renderToStaticMarkup(<CostsPage />);
    expect(defaultPage).toContain('claude-3-sonnet');
    expect(defaultPage).toContain('llama3.1:8b');
  });
});
