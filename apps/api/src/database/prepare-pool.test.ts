import { afterEach, expect, it, vi } from 'vitest';

import { DatabaseService } from './database.service';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it('prepares a bounded pool only in production, tolerating a temporary failure', async () => {
  const db = new DatabaseService();
  const query = vi.fn().mockResolvedValue({}).mockRejectedValueOnce(new Error('offline'));
  vi.spyOn(db, 'getClient').mockReturnValue({
    pool: { query, options: { max: 2 } },
  } as unknown as ReturnType<DatabaseService['getClient']>);
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/test');
  await db.onApplicationBootstrap();
  expect(query).not.toHaveBeenCalled();
  vi.stubEnv('NODE_ENV', 'production');
  await db.onApplicationBootstrap();
  expect(query).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenCalledWith('SELECT 1');
});
