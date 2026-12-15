import { Pool, type PoolClient, type PoolConfig } from 'pg';
export class DatabaseCapacityError extends Error {
  constructor() {
    super('Database connection queue capacity exhausted');
  }
}
type ConnectCallback = Parameters<Pool['connect']>[0];
export class BoundedPostgresPool extends Pool {
  constructor(
    config: PoolConfig,
    private readonly maxPending = 40
  ) {
    super(config);
    if (!Number.isSafeInteger(maxPending) || maxPending < 0 || maxPending > 10000)
      throw new Error('Invalid PostgreSQL pending limit');
  }
  override connect(): Promise<PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    if (
      this.waitingCount >= this.maxPending &&
      (this.waitingCount > 0 ||
        (this.idleCount === 0 && this.totalCount >= (this.options.max ?? 10)))
    ) {
      const error = new DatabaseCapacityError();
      if (callback !== undefined) {
        queueMicrotask(() => callback(error, undefined, () => undefined));
        return;
      }
      return Promise.reject(error);
    }
    if (callback !== undefined) return super.connect(callback);
    return super.connect();
  }
}
