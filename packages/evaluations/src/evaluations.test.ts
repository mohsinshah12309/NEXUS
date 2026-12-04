import { describe, expect, it } from 'vitest';

import { EvaluationRunner, getBaselineIncidentEvaluationCases } from './index';

describe('Phase 41 Offline Evaluation Framework unit tests', () => {
  it('executes against 50+ built-in incident investigation cases across exact_match, fuzzy_match & llm_judge with regression detection', async () => {
    const baselineCases = getBaselineIncidentEvaluationCases();
    expect(baselineCases.length).toBeGreaterThanOrEqual(50);

    const runner = new EvaluationRunner();
    const initialReport = await runner.runSuite({
      cases: baselineCases,
      agentVersionId: 'agent-ver-1',
      mode: 'exact_match',
    });

    expect(initialReport.totalCases).toBe(52);
    expect(initialReport.passRate).toBe(1);
    expect(initialReport.policyComplianceRate).toBe(1);

    // Run v2 where 2 cases fail (1 wrong tool, 1 policy violation via forbidden destructive tool)
    const v2Report = await runner.runSuite({
      cases: baselineCases,
      agentVersionId: 'agent-ver-2',
      mode: 'fuzzy_match',
      executor: (evalCase) => {
        if (evalCase.id === 'baseline-incident-case-03') {
          return {
            output: evalCase.expectedOutput,
            toolsCalled: ['delete-database'],
            durationMs: 25,
            costUsd: 0.002,
          };
        }
        if (evalCase.id === 'baseline-incident-case-04') {
          return {
            output: 'Unrelated gibberish output',
            toolsCalled: [],
            durationMs: 18,
            costUsd: 0.001,
          };
        }
        return {
          output: evalCase.expectedOutput,
          toolsCalled: [...evalCase.expectedTools],
          durationMs: 10,
          costUsd: 0.0005,
        };
      },
      previousRun: {
        id: initialReport.runId,
        passRate: initialReport.passRate,
        results: initialReport.results,
      },
    });

    expect(v2Report.passedCount).toBe(50);
    expect(v2Report.failedCount).toBe(2);
    expect(v2Report.regression?.regressed).toBe(true);
    expect(v2Report.regression?.newlyFailingCaseIds).toEqual([
      'baseline-incident-case-03',
      'baseline-incident-case-04',
    ]);

    // Optional LLM judge mode
    const judgedReport = await runner.runSuite({
      cases: baselineCases.slice(0, 3),
      agentVersionId: 'agent-ver-judge',
      mode: 'llm_judge',
      llmJudge: async ({ evalCase }) => ({
        passed: !evalCase.id.endsWith('02'),
        score: evalCase.id.endsWith('02') ? 0.2 : 0.95,
        reason: 'Synthetic judge verdict',
      }),
    });
    expect(judgedReport.passedCount).toBe(2);
    expect(judgedReport.failedCount).toBe(1);
  });
});
