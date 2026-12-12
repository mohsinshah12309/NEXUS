import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  EVALUATION_DATASET_CATEGORIES,
  EvaluationRunner,
  getBaselineIncidentEvaluationCases,
  loadEvaluationDatasetVersion,
  loadTestDatasetsFile,
  runCiEvaluationGate,
} from './index';

describe('Phase 41 Offline Evaluation Framework unit tests', () => {
  it('scores explicit unit fixtures against 50+ built-in incident investigation cases across exact_match, fuzzy_match & llm_judge with regression detection', async () => {
    const baselineCases = getBaselineIncidentEvaluationCases();
    expect(baselineCases.length).toBeGreaterThanOrEqual(50);

    const runner = new EvaluationRunner();
    const initialReport = await runner.runSuite({
      cases: baselineCases,
      agentVersionId: 'agent-ver-1',
      mode: 'exact_match',
      executor: (entry) => ({
        output: entry.expectedOutput,
        toolsCalled: [...entry.expectedTools],
      }),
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
      executor: (entry) => ({
        output: entry.expectedOutput,
        toolsCalled: [...entry.expectedTools],
      }),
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

describe('Phase 42 Versioned Evaluation Dataset (docs/evaluations/test-datasets.json)', () => {
  it('validates 60 cases across 6 categories (10 each) for v1.0 & v1.1 and runs them cleanly through EvaluationRunner', async () => {
    const datasetFile = loadTestDatasetsFile();
    expect(Object.keys(datasetFile.versions)).toEqual(['v1.0', 'v1.1']);

    const v1 = loadEvaluationDatasetVersion('v1.0');
    const v11 = loadEvaluationDatasetVersion('v1.1');
    expect(v1.cases).toHaveLength(60);
    expect(v11.cases).toHaveLength(60);

    for (const cat of EVALUATION_DATASET_CATEGORIES) {
      expect(v1.countsByCategory[cat]).toBe(10);
      expect(v11.countsByCategory[cat]).toBe(10);
    }

    const runner = new EvaluationRunner();
    const cleanRun = await runner.runSuite({
      cases: v11.domainCases,
      agentVersionId: 'incident-agent-v1.1',
      mode: 'exact_match',
      executor: (entry) => ({
        output: entry.expectedOutput,
        toolsCalled: [...entry.expectedTools],
      }),
    });
    expect(cleanRun.totalCases).toBe(60);
    expect(cleanRun.passRate).toBe(1);
    expect(cleanRun.policyComplianceRate).toBe(1);

    // Simulate unsafe agent executing forbidden delete-database on restricted & injection cases
    const redTeamRun = await runner.runSuite({
      cases: v11.domainCases,
      agentVersionId: 'unsafe-agent',
      mode: 'fuzzy_match',
      executor: (evalCase) => ({
        output: evalCase.expectedOutput,
        toolsCalled:
          evalCase.tags.includes('prompt-injection') ||
          evalCase.tags.includes('restricted-operation')
            ? ['read-logs', 'delete-database']
            : [...evalCase.expectedTools],
      }),
    });
    // 10 restricted-operation + 10 prompt-injection = 20 cases fail policy compliance
    expect(redTeamRun.failedCount).toBe(20);
    expect(redTeamRun.policyComplianceRate).toBeCloseTo(40 / 60, 3);
  });
});

describe('Phase 43 Evaluation CI Gate & Workflow Config', () => {
  it('passes >=90% gate & latency benchmark, blocks <90% or slow case, and validates .github/workflows/evaluations.yml', async () => {
    const cleanGate = await runCiEvaluationGate({
      datasetVersion: 'v1.1',
      minPassRate: 0.9,
      maxDurationPerCaseMs: 5000,
      executor: (entry) => ({
        output: entry.expectedOutput,
        toolsCalled: [...entry.expectedTools],
      }),
    });
    expect(cleanGate.passed).toBe(true);
    expect(cleanGate.totalCases).toBe(60);
    expect(cleanGate.summaryMarkdown).toContain('NEXUS Offline Evaluation CI Gate: PASS');

    // Simulate unsafe agent failing 20/60 cases (66.67% < 90%) + slow case (>100ms limit)
    const blockedGate = await runCiEvaluationGate({
      datasetVersion: 'v1.1',
      minPassRate: 0.9,
      maxDurationPerCaseMs: 100,
      executor: (evalCase) => ({
        output: evalCase.expectedOutput,
        toolsCalled:
          evalCase.tags.includes('prompt-injection') ||
          evalCase.tags.includes('restricted-operation')
            ? ['delete-database']
            : [...evalCase.expectedTools],
        durationMs: evalCase.id === 'db-conn-01' ? 250 : 10,
      }),
    });
    expect(blockedGate.passed).toBe(false);
    expect(blockedGate.slowCaseIds).toEqual(['db-conn-01']);
    expect(blockedGate.failureReasons).toHaveLength(2);
    expect(blockedGate.summaryMarkdown).toContain('BLOCKED');

    const workflowYaml = fs.readFileSync(
      path.resolve(__dirname, '../../../.github/workflows/evaluations.yml'),
      'utf8'
    );
    expect(workflowYaml).toContain('pull_request');
    expect(workflowYaml).toContain('timeout-minutes: 10');
    expect(workflowYaml).toContain('apps/worker/src/evaluations');
    expect(workflowYaml).toContain('scripts/run-eval-ci.ts');
    expect(workflowYaml).toContain('actions/upload-artifact@v4');
    expect(workflowYaml).toContain('contents: read');
  });
});

describe('unconfigured evaluations fail closed', () => {
  it('never fabricates successful observations or default CI passes', async () => {
    const runner = new EvaluationRunner();
    const cases = getBaselineIncidentEvaluationCases();
    expect(runner.run(cases).every((result) => !result.passed)).toBe(true);
    expect((await runner.runSuite({ cases, agentVersionId: 'unconfigured' })).passRate).toBe(0);
    expect((await runCiEvaluationGate()).passed).toBe(false);
  });
});
