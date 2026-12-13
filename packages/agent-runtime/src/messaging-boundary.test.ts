import { expect, it } from 'vitest';

import { AgentTeamBus, runParallelAgentTeam, type AgentTeamMailbox } from './collaboration';
it('binds sender/recipient, isolates mutable copies and deduplicates bounded messages', () => {
  const bus = new AgentTeamBus('org', 'exec', 2, ['a', 'b', 'c']),
    mailbox = bus.mailbox('a');
  const input = {
    fromAgentId: 'a',
    toAgentId: 'b',
    type: 'finding_share' as const,
    round: 1,
    subject: 'evidence',
    payload: { value: 'ok' },
    idempotencyKey: 'one',
  };
  const first = mailbox.publish(input);
  expect(first).toMatchObject({ protocolVersion: 1, correlationId: 'exec', organizationId: 'org' });
  expect(mailbox.publish(input).id).toBe(first.id);
  expect(() => mailbox.publish({ ...input, fromAgentId: 'b' })).toThrow('sender');
  expect(() => mailbox.publish({ ...input, payload: { value: 'changed' } })).toThrow('conflict');
  first.payload['value'] = 'changed';
  expect(bus.getTranscript()[0]?.payload['value']).toBe('ok');
  expect(bus.mailbox('c').getTranscript()).toEqual([]);
  expect(() => mailbox.getMessagesFor('b')).toThrow('recipient');
  expect(() =>
    mailbox.publish({ ...input, idempotencyKey: 'large', payload: { value: 'x'.repeat(65537) } })
  ).toThrow('limit');
  bus.close();
  expect(() => mailbox.publish(input)).toThrow('closed');
});
it('bounds stalled teams and revokes retained mailboxes after completion', async () => {
  let mailbox: AgentTeamMailbox | undefined;
  await expect(
    runParallelAgentTeam({
      organizationId: 'org',
      executionId: 'exec',
      context: {},
      timeoutMs: 20,
      workers: [
        {
          agentId: 'a',
          role: 'test',
          runInitial: async (_ctx, bus): Promise<never> => {
            mailbox = bus;
            return new Promise(() => undefined);
          },
        },
      ],
    })
  ).rejects.toThrow('deadline');
  expect(mailbox?.signal.aborted).toBe(true);
  expect(() =>
    mailbox?.publish({
      fromAgentId: 'a',
      type: 'finding_share',
      round: 1,
      subject: 'late',
      payload: {},
    })
  ).toThrow('sender');
});
