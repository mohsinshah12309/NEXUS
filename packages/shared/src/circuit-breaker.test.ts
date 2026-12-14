import { expect, it, vi } from 'vitest';

import { CircuitBreaker, CircuitOpenError } from './circuit-breaker';
it('opens after failures, ignores stale success and allows only one recovery probe', async () => {
  let now = 0,
    release: (value: string) => void = () => undefined;
  const changes: string[] = [];
  const circuit = new CircuitBreaker({
    threshold: 2,
    cooldownMs: 10,
    now: (): number => now,
    onTransition: (state): number => changes.push(state.state),
  });
  const old = circuit.run(
    () =>
      new Promise<string>((resolve) => {
        release = resolve;
      })
  );
  const fail = vi.fn().mockRejectedValue(new Error('down'));
  await expect(circuit.run(fail)).rejects.toThrow('down');
  await expect(circuit.run(fail)).rejects.toThrow('down');
  release('old success');
  await old;
  expect(circuit.snapshot().state).toBe('open');
  await expect(circuit.run(fail)).rejects.toBeInstanceOf(CircuitOpenError);
  expect(fail).toHaveBeenCalledTimes(2);
  now = 10;
  const probe = circuit.run(
    () =>
      new Promise<string>((resolve) => {
        release = resolve;
      })
  );
  await expect(circuit.run(fail)).rejects.toBeInstanceOf(CircuitOpenError);
  expect(circuit.snapshot()).toMatchObject({ state: 'half-open', inFlight: 1 });
  release('healthy');
  await probe;
  expect(circuit.snapshot()).toMatchObject({ state: 'closed', failures: 0, inFlight: 0 });
  expect(changes).toEqual(['open', 'half-open', 'closed']);
  await expect(circuit.run(fail, () => false)).rejects.toThrow('down');
  expect(circuit.snapshot().failures).toBe(0);
});
it('does not treat an abandoned streaming probe as a successful recovery', async () => {
  let now = 0;
  const circuit = new CircuitBreaker({ threshold: 1, cooldownMs: 10, now: (): number => now });
  await expect(
    circuit.run(async () => {
      throw new Error('down');
    })
  ).rejects.toThrow();
  now = 10;
  const iterator = circuit.stream(async function* () {
    yield 1;
    yield 2;
  });
  expect((await iterator.next()).value).toBe(1);
  await iterator.return(undefined);
  expect(circuit.snapshot()).toMatchObject({ state: 'open', inFlight: 0 });
  now = 20;
  const output: number[] = [];
  for await (const item of circuit.stream(async function* () {
    yield 3;
  }))
    output.push(item);
  expect(output).toEqual([3]);
  expect(circuit.snapshot().state).toBe('closed');
});
