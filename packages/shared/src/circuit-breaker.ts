export interface CircuitSnapshot {
  readonly state: 'closed' | 'open' | 'half-open';
  readonly failures: number;
  readonly inFlight: number;
  readonly retryAfterMs: number;
}
export interface CircuitOptions {
  readonly threshold?: number;
  readonly cooldownMs?: number;
  readonly now?: () => number;
  readonly onTransition?: (state: CircuitSnapshot) => void;
}
export class CircuitOpenError extends Error {
  constructor() {
    super('Dependency circuit open');
  }
}
export class CircuitBreaker {
  private state: CircuitSnapshot['state'] = 'closed';
  private failures = 0;
  private retryAt = 0;
  private generation = 0;
  private active = 0;
  private readonly threshold: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  constructor(private readonly options: CircuitOptions = {}) {
    this.threshold = options.threshold ?? 3;
    this.cooldownMs = options.cooldownMs ?? 30000;
    this.now = options.now ?? ((): number => performance.now());
    if (
      !Number.isInteger(this.threshold) ||
      this.threshold < 1 ||
      this.threshold > 100 ||
      !Number.isFinite(this.cooldownMs) ||
      this.cooldownMs < 1 ||
      this.cooldownMs > 3600000
    )
      throw new Error('Invalid circuit configuration');
  }
  snapshot(): CircuitSnapshot {
    return {
      state: this.state,
      failures: this.failures,
      inFlight: this.active,
      retryAfterMs: Math.max(0, this.retryAt - this.now()),
    };
  }
  private transition(state: CircuitSnapshot['state']): void {
    this.state = state;
    this.generation++;
    try {
      this.options.onTransition?.(this.snapshot());
    } catch {
      /* Instrumentation cannot change dependency admission. */
    }
  }
  private enter(): number {
    if (this.state === 'half-open') throw new CircuitOpenError();
    if (this.state === 'open') {
      if (this.now() < this.retryAt) throw new CircuitOpenError();
      this.transition('half-open');
    }
    this.active++;
    return this.generation;
  }
  private success(generation: number): void {
    if (generation !== this.generation) return;
    this.failures = 0;
    this.retryAt = 0;
    if (this.state !== 'closed') this.transition('closed');
  }
  private failed(generation: number, count: boolean): void {
    if (generation !== this.generation) return;
    if (count) this.failures++;
    if (this.state === 'half-open' || this.failures >= this.threshold) {
      this.retryAt = this.now() + this.cooldownMs;
      this.transition('open');
    }
  }
  async run<T>(
    operation: () => Promise<T>,
    isFailure: (error: unknown) => boolean = () => true,
    isFailedResult: (value: T) => boolean = () => false
  ): Promise<T> {
    const generation = this.enter();
    try {
      const value = await operation();
      if (isFailedResult(value)) this.failed(generation, true);
      else this.success(generation);
      return value;
    } catch (error) {
      this.failed(generation, isFailure(error));
      throw error;
    } finally {
      this.active--;
    }
  }
  async *stream<T>(
    operation: () => AsyncIterable<T>,
    isFailure: (error: unknown) => boolean = () => true
  ): AsyncGenerator<T> {
    const generation = this.enter();
    let settled = false;
    try {
      for await (const value of operation()) yield value;
      this.success(generation);
      settled = true;
    } catch (error) {
      this.failed(generation, isFailure(error));
      settled = true;
      throw error;
    } finally {
      if (!settled) this.failed(generation, false);
      this.active--;
    }
  }
}
