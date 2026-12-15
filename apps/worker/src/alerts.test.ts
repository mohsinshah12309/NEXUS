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
