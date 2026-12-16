import { expect, it } from 'vitest';

import { alertSender } from './alerts';
it('defaults to the free local inbox and rejects private-network webhook targets', async () => {
  const alert = {
    id: 'a',
    organizationId: '11111111-1111-4111-8111-111111111111',
    kind: 'availability' as const,
    status: 'pending',
    attempts: 1,
    createdAt: new Date().toISOString(),
  };
  await expect(alertSender()(alert)).resolves.toBe('inbox');
  await expect(
    alertSender(
      JSON.stringify([
        {
          organizationId: alert.organizationId,
          url: 'https://127.0.0.1/hook',
          secret: 'a'.repeat(32),
        },
      ])
    )(alert)
  ).rejects.toThrow('EGRESS_DENIED');
});
it('filters subscriptions and refuses ambiguous rotation', async () => {
  const organizationId = '11111111-1111-4111-8111-111111111111';
  const target = {
    organizationId,
    url: 'https://127.0.0.1',
    secret: 'a'.repeat(32),
    keyId: 'next',
    kinds: ['latency'],
  };
  const alert = {
    organizationId,
    id: 'a',
    status: 'pending',
    createdAt: new Date().toISOString(),
    attempts: 1,
    kind: 'availability' as const,
  };
  expect(await alertSender(JSON.stringify([target]))(alert)).toBe('inbox');
  expect(() => alertSender(JSON.stringify([target, target]))).toThrow();
  expect(() => alertSender(JSON.stringify([{ ...target, keyId: 'invalid key' }]))).toThrow();
});
