import { expect, it } from 'vitest';

import { embedKnowledge, prepareKnowledge } from './knowledge';
it('chunks deterministically with provenance, overlap, redaction and normalized local vectors', () => {
  const input = {
    id: 'guide',
    expectedVersion: 0,
    title: 'Guide',
    source: 'runbooks/git/rev1',
    resources: ['api'],
    content: 'database timeout '.repeat(100) + 'person@example.test',
  };
  const a = prepareKnowledge('org', input),
    b = prepareKnowledge('org', input);
  expect(a.chunks).toEqual(b.chunks);
  expect(a.chunks.length).toBeGreaterThan(1);
  expect(a.chunks[0]?.end).toBeGreaterThan(a.chunks[1]?.start ?? Infinity);
  expect(JSON.stringify(a)).not.toContain('person@example.test');
  expect(a.embeddingVersion).toBe('lexical-hash-v1');
  const vector = embedKnowledge('database timeout');
  expect(vector.reduce((sum, v) => sum + v * v, 0)).toBeCloseTo(1);
  expect(prepareKnowledge('other', input).chunks[0]?.id).not.toBe(a.chunks[0]?.id);
  expect(prepareKnowledge('org', { ...input, expectedVersion: 1 }).chunks[0]?.id).not.toBe(
    a.chunks[0]?.id
  );
});
