import { describe, expect, it, vi } from 'vitest';

import {
  InMemoryExecutionHistoryStore,
  executeIdempotentActivity,
} from './activities/execution-history';
import { InMemoryOperationJournal, fingerprintOperation } from './activities/operation-journal';

const identity = {
  organizationId: 'tenant',
  executionId: 'execution',
  idempotencyKey: 'operation',
  fingerprint: 'hash',
};
const input = {
  organizationId: 'tenant',
  executionId: 'execution',
  idempotencyKey: 'operation',
  stepName: 'execute',
  sideEffectInput: { action: 'restart' },
};

describe('Phase 74 durable operation protocol', () => {
  it('canonicalizes object order while preserving payload differences', () => {
    expect(fingerprintOperation({ b: 2, a: 1 })).toBe(fingerprintOperation({ a: 1, b: 2 }));
    expect(fingerprintOperation({ a: 2 })).not.toBe(fingerprintOperation({ a: 1 }));
  });
  it('admits one of 20 concurrent mutating attempts', async () => {
    const historyStore = new InMemoryExecutionHistoryStore();
    const execute = vi.fn(async () => ({ result: 'done' }));
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        executeIdempotentActivity({ ...input, historyStore, execute })
      )
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const replay = await executeIdempotentActivity({ ...input, historyStore, execute });
    expect(replay.reusedCachedResult).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('retains an ambiguous intent after a side effect and lost response', async () => {
    const historyStore = new InMemoryExecutionHistoryStore();
    let effects = 0;
    const execute = async (): Promise<{ result: string }> => {
      effects += 1;
      throw new Error('Lost response');
    };
    await expect(executeIdempotentActivity({ ...input, historyStore, execute })).rejects.toThrow(
      'Lost response'
    );
    await expect(
      executeIdempotentActivity({ ...input, historyStore, execute })
    ).rejects.toMatchObject({ type: 'NexusOperationInDoubt', nonRetryable: true });
    expect(effects).toBe(1);
  });
  it('repairs a failed checkpoint write from the committed journal', async () => {
    const historyStore = new InMemoryExecutionHistoryStore();
    const original = historyStore.saveCompletedStep.bind(historyStore);
    vi.spyOn(historyStore, 'saveCompletedStep')
      .mockRejectedValueOnce(new Error('storage outage'))
      .mockImplementation(original);
    const execute = vi.fn(async () => ({ result: 'done' }));
    await expect(executeIdempotentActivity({ ...input, historyStore, execute })).rejects.toThrow(
      'storage outage'
    );
    expect((await executeIdempotentActivity({ ...input, historyStore, execute })).result).toBe(
      'done'
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(historyStore.records.size).toBe(1);
  });
  it('rejects changed payloads and never gives a different tenant the original result', async () => {
    const historyStore = new InMemoryExecutionHistoryStore();
    const execute = vi.fn(async () => ({ result: 'private-result' }));
    await executeIdempotentActivity({ ...input, historyStore, execute });
    await expect(
      executeIdempotentActivity({
        ...input,
        historyStore,
        execute,
        sideEffectInput: { action: 'delete' },
      })
    ).rejects.toThrow('different operation input');
    await expect(
      executeIdempotentActivity({ ...input, organizationId: 'other', historyStore, execute })
    ).rejects.toMatchObject({ type: 'NexusCheckpointScopeMismatch' });
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('rejects ownership takeover and missing journaling capabilities', async () => {
    const journal = new InMemoryOperationJournal();
    const claim = await journal.claim(identity);
    expect(claim.state).toBe('acquired');
    const record = {
      ...input,
      attempt: 1,
      status: 'completed' as const,
      result: 'done',
      durationMs: 0,
      completedAt: new Date().toISOString(),
    };
    await expect(journal.complete(identity, 'other-owner', record)).rejects.toThrow('owner');
    expect((await journal.claim(identity)).state).toBe('in_doubt');
    await expect(
      executeIdempotentActivity({
        ...input,
        historyStore: { findCompletedStep: vi.fn(), saveCompletedStep: vi.fn() },
        execute: vi.fn(),
      })
    ).rejects.toMatchObject({ type: 'NexusJournalRequired' });
  });
});
