import { expect, it, vi } from 'vitest';

import { Observability } from '@nexus/observability';
import { QuotaExceededError } from '@nexus/shared';

import { createMeteredProvider, InMemoryUsageLedger } from './activities/llm-usage';
it('reserves before calling the provider, settles confirmed usage and retains unknown outcomes', async () => {
  const quota = {
      reserve: vi.fn().mockResolvedValue(undefined),
      settle: vi.fn().mockResolvedValue(undefined),
    },
    generate = vi.fn().mockResolvedValue('answer'),
    complete = vi.fn().mockResolvedValue({
      content: 'answer',
      provider: 'fixture',
      model: 'free',
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      usageSource: 'provider',
      durationMs: 1,
    });
  const meter = createMeteredProvider(
      { name: 'fixture', generate, complete },
      new InMemoryUsageLedger(),
      '[]',
      quota
    ),
    scope = new Observability();
  const run = (): Promise<string> =>
    scope.withAgentContext({ organizationId: 'org', executionId: 'exec' }, () =>
      meter.generate('hello')
    );
  quota.reserve.mockRejectedValueOnce(new QuotaExceededError());
  await expect(run()).rejects.toThrow('quota');
  expect(complete).not.toHaveBeenCalled();
  await run();
  expect(quota.reserve).toHaveBeenLastCalledWith(
    'org',
    expect.stringMatching(/^tokens:/),
    'tokens',
    9197
  );
  expect(quota.settle).toHaveBeenCalledWith('org', expect.any(String), 5);
  complete.mockRejectedValueOnce(new Error('unknown provider outcome'));
  await expect(run()).rejects.toThrow('unknown');
  expect(quota.settle).toHaveBeenCalledTimes(1);
  complete.mockResolvedValueOnce({
    content: 'answer',
    provider: 'fixture',
    model: 'free',
    usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
    usageSource: 'estimated',
    durationMs: 1,
  });
  await run();
  expect(quota.settle).toHaveBeenCalledTimes(1);
});
