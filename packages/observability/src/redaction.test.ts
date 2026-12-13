import { expect, it } from 'vitest';

import { Observability, getGlobalTraceStore } from './index';
it('redacts trace attributes, event payloads and exception messages before storage', async () => {
  const telemetry = new Observability();
  await expect(
    telemetry.withExecutionSpan(
      'llm.call',
      { executionId: 'pii-test', organizationId: 'org' },
      async (span) => {
        span.setAttributes({ email: 'person@example.test', accessToken: 'opaque-private-token' });
        span.addEvent('contact person@example.test', { phone: '+1 (212) 555-1234' });
        throw new Error('Account person@example.test failed with password=hidden');
      }
    )
  ).rejects.toThrow('Account');
  const stored = JSON.stringify(getGlobalTraceStore().getSpansByExecutionId('pii-test'));
  for (const value of [
    'person@example.test',
    'opaque-private-token',
    '555-1234',
    'password=hidden',
  ])
    expect(stored).not.toContain(value);
  expect(stored).toContain('REDACTED');
});
