import { createHash } from 'node:crypto';

import { z } from 'zod';

import { EXECUTION_STATUS_VALUES } from './types/execution';

const Status = z.enum(EXECUTION_STATUS_VALUES);
const Payload = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('execution.created'),
      data: z
        .object({ workflowVersionId: z.string().uuid(), agentId: z.string().uuid().nullable() })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('execution.status_changed'),
      data: z.object({ from: Status, to: Status }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('execution.step_completed'),
      data: z
        .object({
          stepName: z.enum([
            'triage',
            'investigate',
            'planRemediation',
            'executeRemediation',
            'verifyRecovery',
          ]),
          resultSha256: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .strict(),
    })
    .strict(),
]);
export const DomainEventSchema = z
  .object({
    schemaVersion: z.literal(1),
    eventId: z.string().uuid(),
    organizationId: z.string().uuid(),
    aggregateType: z.literal('execution'),
    aggregateId: z.string().uuid(),
    sequence: z.number().int().positive().safe(),
    correlationId: z.string().uuid(),
    causationId: z.string().uuid().nullable(),
    occurredAt: z.string().datetime({ offset: true }),
    producer: z.enum(['api', 'worker']),
    payload: Payload,
  })
  .strict();
export type DomainEvent = z.infer<typeof DomainEventSchema>;
/** Parse at every ingress; tenant identity must come from trusted authentication. */
export function parseDomainEvent(raw: unknown, organizationId: string): DomainEvent {
  const event = DomainEventSchema.parse(raw);
  if (event.organizationId !== organizationId) throw new Error('Domain event tenant mismatch');
  return event;
}
/** Strict parsing produces stable field order, independent of transport JSON key order. */
export function domainEventDigest(raw: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(DomainEventSchema.parse(raw)))
    .digest('hex');
}
