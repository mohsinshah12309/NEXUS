import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseIncidentEvaluationDataset } from '@nexus/evaluations';

import { runIncidentContractGate } from './incident-evaluator';

const datasetPath = path.resolve('docs/evaluations/incident-contracts-v2.json');
afterEach(() => vi.unstubAllGlobals());
describe('actual offline incident pipeline gate', () => {
  it('runs all real agent stages and authorization/recovery checks without network access', async () => {
    const network = vi.fn(() =>
      Promise.reject(new Error('Offline evaluation attempted a network request'))
    );
    vi.stubGlobal('fetch', network);
    const report = await runIncidentContractGate(datasetPath);
    expect(report.results.filter((entry) => !entry.passed)).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.results).toHaveLength(12);
    expect(network).not.toHaveBeenCalled();
  });
  it('fails when expectations or runtime authorization regress instead of echoing the oracle', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'nexus-eval-'));
    try {
      const dataset = parseIncidentEvaluationDataset(JSON.parse(readFileSync(datasetPath, 'utf8')));
      const first = dataset.cases[0];
      if (first === undefined) throw new Error('Missing case');
      first.expected.cause = 'deliberately-wrong-oracle';
      first.scenario.mutationGrant = false;
      const target = path.join(directory, 'mutant.json');
      writeFileSync(target, JSON.stringify(dataset));
      const report = await runIncidentContractGate(target);
      expect(report.passed).toBe(false);
      expect(report.results[0]?.failures).toEqual(
        expect.arrayContaining(['cause', 'policy', 'outcome', 'missing_tool'])
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
