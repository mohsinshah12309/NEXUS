import { expect, it, vi } from 'vitest';

import { Bulkhead, BulkheadFullError, BulkheadCancelledError } from './bulkhead';
it('reserves workload capacity, bounds tenants and releases only when work settles', async () => {
  const b = new Bulkhead({ perTenant: 1, llm: 2, tool: 1 });
  let release: () => void = () => undefined;
  const first = b.run(
    'a',
    'llm',
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );
  const rejected = vi.fn();
  await expect(b.run('a', 'tool', rejected)).rejects.toBeInstanceOf(BulkheadFullError);
  await expect(b.run('b', 'tool', async () => 42)).resolves.toBe(42);
  await expect(b.run('b', 'llm', async () => 43)).resolves.toBe(43);
  expect(rejected).not.toHaveBeenCalled();
  expect(b.snapshot()).toEqual({ llm: 1, tool: 0, tenants: 1 });
  release();
  await first;
  expect(b.snapshot()).toEqual({ llm: 0, tool: 0, tenants: 0 });
});
it('bounds total work and retains slots for canceled but unsettled operations', async () => {
  const b = new Bulkhead({ perTenant: 2, llm: 1, tool: 1 });
  const c = new AbortController();
  let release: () => void = () => undefined;
  const first = b.run(
    'a',
    'llm',
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    c.signal
  );
  c.abort();
  await expect(b.run('b', 'llm', async () => 1)).rejects.toBeInstanceOf(BulkheadFullError);
  await expect(b.run('b', 'tool', async () => 1, c.signal)).rejects.toBeInstanceOf(
    BulkheadCancelledError
  );
  release();
  await first;
  await expect(
    b.run('a', 'llm', async () => {
      throw new Error('failed');
    })
  ).rejects.toThrow('failed');
  await expect(b.run('b', 'llm', async () => 1)).resolves.toBe(1);
  expect(b.snapshot().tenants).toBe(0);
});
