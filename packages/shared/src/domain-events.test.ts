import { randomUUID } from 'node:crypto';

import { expect, it } from 'vitest';

import { DomainEventSchema, domainEventDigest, parseDomainEvent } from './domain-events';
const event = {
  schemaVersion: 1,
  eventId: randomUUID(),
  organizationId: randomUUID(),
  aggregateType: 'execution',
  aggregateId: randomUUID(),
  sequence: 1,
  correlationId: randomUUID(),
  causationId: null,
  occurredAt: '2026-12-14T00:00:00Z',
  producer: 'api',
  payload: { type: 'execution.created', data: { workflowVersionId: randomUUID(), agentId: null } },
};
it('round trips strict tenant scoped envelopes without losing sequence or correlation', () => {
  const parsed = parseDomainEvent(JSON.parse(JSON.stringify(event)), event.organizationId);
  expect(parsed).toEqual(event);
  expect(() => parseDomainEvent(event, randomUUID())).toThrow('tenant');
  const reordered = Object.fromEntries(Object.entries(event).reverse());
  expect(domainEventDigest(reordered)).toBe(domainEventDigest(event));
  expect(domainEventDigest({ ...event, sequence: 2 })).not.toBe(domainEventDigest(event));
});
it('rejects incompatible versions, unknown fields, unsafe sequences and untyped payloads', () => {
  for (const change of [
    { schemaVersion: 2 },
    { sequence: 0 },
    { sequence: 1.5 },
    { sequence: Number.MAX_SAFE_INTEGER + 1 },
    { correlationId: '' },
    { organizationId: undefined },
    { payload: { type: 'arbitrary', data: {} } },
    { secret: 'must not persist' },
    { payload: { type: 'execution.created', data: { ...event.payload.data, prompt: 'private' } } },
  ])
    expect(DomainEventSchema.safeParse({ ...event, ...change }).success).toBe(false);
  expect(
    DomainEventSchema.safeParse({
      ...event,
      payload: { type: 'execution.status_changed', data: { from: 'pending', to: 'running' } },
    }).success
  ).toBe(true);
  expect(
    DomainEventSchema.safeParse({
      ...event,
      payload: {
        type: 'execution.step_completed',
        data: { stepName: 'triage', resultSha256: 'a'.repeat(64) },
      },
    }).success
  ).toBe(true);
});
