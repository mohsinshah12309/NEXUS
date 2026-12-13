import { describe, expect, it, vi } from 'vitest';

import {
  VersionedLLMProvider,
  LLMGatewayError,
  ResilientLLMProvider,
  type LLMProvider,
} from '@nexus/ai-core';
import { Observability } from '@nexus/observability';

import { InMemoryExecutionHistoryStore } from './activities/execution-history';
import { createRuntimeIncidentActivities } from './activities/incident.activities';
import {
  createMeteredProvider,
  InMemoryUsageLedger,
  type UsageRecord,
} from './activities/llm-usage';

const prices = JSON.stringify([
  {
    provider: 'fixture',
    model: 'mock',
    version: 'test-v1',
    inputUsdPerMillion: 1,
    outputUsdPerMillion: 3,
  },
]);
const response = {
  content: 'result',
  provider: 'fixture',
  model: 'mock',
  usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
  usageSource: 'provider' as const,
  durationMs: 1,
};
const scope = new Observability();
const run = <T>(fn: () => Promise<T>): Promise<T> =>
  scope.withAgentContext({ organizationId: 'org', executionId: 'exec' }, fn);
const fixture = (): LLMProvider => ({
  name: 'fixture',
  generate: vi.fn().mockResolvedValue('result'),
  complete: vi.fn().mockResolvedValue(response),
});

describe('durable LLM usage accounting', () => {
  it('preserves provider usage and price version without double aggregation on repeated completion', async () => {
    const ledger = new InMemoryUsageLedger();
    const metered = createMeteredProvider(fixture(), ledger, prices);
    await run(() => metered.generate('test'));
    const record = [...ledger.entries.values()][0] as UsageRecord;
    expect(record.price?.version).toBe('test-v1');
    expect(record.usageSource).toBe('provider');
    await Promise.all(Array.from({ length: 20 }, () => ledger.complete(record)));
    expect(await ledger.totals('org', 'exec')).toEqual({
      inputTokens: 100,
      outputTokens: 20,
      costUsd: 0.00016,
      pendingCalls: 0,
      estimatedCalls: 0,
      unpricedCalls: 0,
    });
    await expect(ledger.complete({ ...record, costUsd: 3 })).rejects.toThrow('binding conflict');
    expect((await ledger.totals('other', 'exec')).costUsd).toBe(0);
  });
  it('replays a completed activity without another provider call or usage charge', async () => {
    const historyStore = new InMemoryExecutionHistoryStore();
    const provider = fixture();
    const activities = createRuntimeIncidentActivities(
      { LLM_PRICES_JSON: prices },
      { historyStore, llmProvider: provider }
    );
    const input = { organizationId: 'org', executionId: 'exec', prompt: 'test' };
    await activities.llmCompletionActivity(input);
    expect((await activities.llmCompletionActivity(input)).reusedCachedResult).toBe(true);
    expect(provider.complete).toHaveBeenCalledTimes(1);
    expect((await historyStore.usageLedger.totals('org', 'exec')).costUsd).toBe(0.00016);
  });

  it('counts a new actual provider request separately and leaves failed calls explicitly pending', async () => {
    const ledger = new InMemoryUsageLedger();
    const provider = fixture();
    const metered = createMeteredProvider(provider, ledger, prices);
    await run(() => metered.generate('test'));
    await run(() => metered.generate('test'));
    expect((await ledger.totals('org', 'exec')).costUsd).toBe(0.00032);
    const failing = createMeteredProvider(
      { name: 'failed', generate: vi.fn().mockRejectedValue(new Error('connection lost')) },
      ledger
    );
    await expect(run(() => failing.generate('test'))).rejects.toThrow('connection lost');
    expect((await ledger.totals('org', 'exec')).pendingCalls).toBe(1);
  });
  it('marks estimates separately from provider-reported usage', async () => {
    const ledger = new InMemoryUsageLedger();
    const provider = fixture();
    vi.mocked(provider.complete).mockResolvedValue({ ...response, usageSource: 'estimated' });
    await run(() => createMeteredProvider(provider, ledger, prices).generate('test'));
    expect((await ledger.totals('org', 'exec')).estimatedCalls).toBe(1);
  });

  it('never treats absent prices as zero-priced completion', async () => {
    const ledger = new InMemoryUsageLedger();
    await run(() => createMeteredProvider(fixture(), ledger).generate('test'));
    expect(await ledger.totals('org', 'exec')).toMatchObject({ costUsd: 0, unpricedCalls: 1 });
  });
  it('fails before sending when persistence or trusted execution scope is missing', async () => {
    const provider = fixture();
    const ledger = new InMemoryUsageLedger();
    const metered = createMeteredProvider(provider, ledger);
    await expect(metered.generate('test')).rejects.toThrow('scope');
    vi.spyOn(ledger, 'reserve').mockRejectedValue(new Error('database unavailable'));
    await expect(run(() => metered.generate('test'))).rejects.toThrow('database unavailable');
    expect(provider.complete).not.toHaveBeenCalled();
  });
  it('captures failed and successful fallback attempts separately', async () => {
    const ledger = new InMemoryUsageLedger();
    const first = createMeteredProvider(
      {
        name: 'failed',
        generate: vi.fn().mockRejectedValue(new LLMGatewayError('unavailable', true)),
      },
      ledger
    );
    const second = createMeteredProvider(fixture(), ledger, prices);
    await run(() => new ResilientLLMProvider([first, second]).generate('test'));
    expect(await ledger.totals('org', 'exec')).toMatchObject({ pendingCalls: 1, costUsd: 0.00016 });
  });
  it('rejects invalid provider counts and duplicate price definitions', async () => {
    const provider = fixture();
    vi.mocked(provider.complete).mockResolvedValue({
      ...response,
      usage: { inputTokens: -1, outputTokens: 0, totalTokens: -1 },
    });
    const ledger = new InMemoryUsageLedger();
    await expect(
      run(() => createMeteredProvider(provider, ledger).generate('test'))
    ).rejects.toThrow('Invalid provider usage');
    const rates: unknown[] = JSON.parse(prices);
    expect(() =>
      createMeteredProvider(fixture(), ledger, JSON.stringify([...rates, rates[0]]))
    ).toThrow('Duplicate model price');
  });
});

it('persists immutable request versions before inference and preserves them in usage records', async () => {
  const ledger = new InMemoryUsageLedger();
  const provider = new VersionedLLMProvider(createMeteredProvider(fixture(), ledger, prices));
  await run(() => provider.complete({ prompt: 'context', systemPrompt: 'policy' }));
  const entry = [...ledger.entries.values()][0];
  expect(entry?.versions?.promptVersion).toMatch(/^[a-f0-9]{64}$/);
  expect(entry?.versions?.contextVersion).toMatch(/^[a-f0-9]{64}$/);
});

it('rejects changing the reserved version manifest during completion', async () => {
  const ledger = new InMemoryUsageLedger();
  await run(() =>
    new VersionedLLMProvider(createMeteredProvider(fixture(), ledger, prices)).complete({
      prompt: 'context',
      systemPrompt: 'policy',
    })
  );
  const record = [...ledger.entries.values()][0] as UsageRecord;
  if (record.versions === undefined) throw new Error('Missing versions');
  await expect(
    ledger.complete({ ...record, versions: { ...record.versions, promptVersion: '0'.repeat(64) } })
  ).rejects.toThrow('binding');
});
