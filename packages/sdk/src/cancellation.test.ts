import { it, expect, vi } from 'vitest';

import { NexusClient } from './client';
it('cancels backoff and does not replay ambiguous mutations', async () => {
  const fetchImpl = vi.fn().mockRejectedValue(Error('offline'));
  const client = new NexusClient({
    baseUrl: 'http://localhost:3001',
    fetchImpl,
    maxRetries: 3,
    retryDelayMs: 10000,
  });
  await expect(client.request('/executions', { method: 'POST' })).rejects.toMatchObject({
    code: 'NETWORK_OR_TIMEOUT',
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const controller = new AbortController();
  const pending = client.request('/agents', { signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  await expect(client.request('/agents', { signal: controller.signal })).rejects.toMatchObject({
    code: 'CANCELLED',
  });
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
