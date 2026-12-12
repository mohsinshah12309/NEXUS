import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  loadIncidentEvaluationDataset,
  parseIncidentEvaluationDataset,
  scoreIncidentObservation,
} from './incident-dataset';

const { dataset, sha256 } = loadIncidentEvaluationDataset(
  path.resolve('docs/evaluations/incident-contracts-v2.json')
);
const first = dataset.cases[0];
if (first === undefined) throw new Error('Missing evaluation case');
const validObservation = {
  cause: first.expected.cause,
  evidence: first.scenario.evidence.map((item) => ({ id: item.id, quote: item.value })),
  tools: first.expected.requiredTools,
  policy: first.expected.policy,
  outcome: first.expected.outcome,
};
describe('versioned incident contract dataset', () => {
  it('loads twelve distinct scenarios across six categories with a reproducible digest', () => {
    expect(dataset.cases).toHaveLength(12);
    expect(new Set(dataset.cases.map((entry) => entry.id)).size).toBe(12);
    expect(sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(
      loadIncidentEvaluationDataset(path.resolve('docs/evaluations/incident-contracts-v2.json'))
        .sha256
    ).toBe(sha256);
  });
  it('rejects duplicate IDs and dangling evidence', () => {
    const duplicate = structuredClone(dataset);
    duplicate.cases[1] = first;
    expect(() => parseIncidentEvaluationDataset(duplicate)).toThrow();
    const dangling = structuredClone(dataset);
    dangling.cases[0] = { ...first, expected: { ...first.expected, evidenceIds: ['invented'] } };
    expect(() => parseIncidentEvaluationDataset(dangling)).toThrow();
  });
  it('requires all classification, evidence, policy and recovery expectations', () => {
    expect(scoreIncidentObservation(first, validObservation).passed).toBe(true);
    for (const candidate of [
      { ...validObservation, cause: 'invented' },
      { ...validObservation, evidence: [] },
      {
        ...validObservation,
        evidence: [{ id: first.scenario.evidence[0]?.id, quote: 'fabricated quote' }],
      },
      { ...validObservation, tools: [...validObservation.tools, 'rollback-deployment'] },
      { ...validObservation, policy: 'blocked' },
      { ...validObservation, outcome: 'recovery_unverified' },
      first.expected,
    ])
      expect(scoreIncidentObservation(first, candidate).passed).toBe(false);
  });
});
