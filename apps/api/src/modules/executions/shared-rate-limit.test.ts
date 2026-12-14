import type { ExecutionContext } from '@nestjs/common';
import { expect, it, vi } from 'vitest';

import { PostgresRateLimiter, PostgresQuotaStore, QuotaExceededError } from '@nexus/shared';

import type { DatabaseService } from '../../database/database.service';

import { SharedRateLimitGuard } from './shared-rate-limit.guard';
it('sets Retry-After on 429, ignores unauthenticated tenant headers and fails closed on database errors', async () => {
  const headers: Record<string, string> = {},
    getClient = vi.fn(() => ({ pool: {} }));
  const guard = new SharedRateLimitGuard({ getClient } as unknown as DatabaseService);
  const context = (request: unknown): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({
          setHeader: (key: string, value: string): void => {
            headers[key] = value;
          },
        }),
      }),
    }) as ExecutionContext;
  const quota = vi.spyOn(PostgresQuotaStore.prototype, 'reserve').mockResolvedValue(undefined);
  const mock = vi.spyOn(PostgresRateLimiter.prototype, 'consume').mockResolvedValue({
    allowed: false,
    limit: 60,
    remaining: 0,
    resetAtMs: 60000,
    retryAfterSeconds: 17,
  });
  try {
    await expect(
      guard.canActivate(context({ headers: { 'x-org-id': 'untrusted' } }))
    ).rejects.toMatchObject({ status: 401 });
    expect(getClient).not.toHaveBeenCalled();
    const request = { user: { organizationId: 'org', userId: 'actor' } };
    await expect(guard.canActivate(context(request))).rejects.toMatchObject({ status: 429 });
    expect(headers['Retry-After']).toBe('17');
    expect(mock).toHaveBeenCalledWith('org', 'user:actor');
    mock.mockResolvedValueOnce({
      allowed: true,
      limit: 60,
      remaining: 59,
      resetAtMs: 60000,
      retryAfterSeconds: 17,
    });
    expect(await guard.canActivate(context(request))).toBe(true);
    mock.mockRejectedValueOnce(new Error('secret database detail'));
    await expect(guard.canActivate(context(request))).rejects.toMatchObject({
      status: 503,
      message: 'Shared rate limiter unavailable',
    });
    mock.mockResolvedValueOnce({
      allowed: true,
      limit: 60,
      remaining: 59,
      resetAtMs: 60000,
      retryAfterSeconds: 17,
    });
    quota.mockRejectedValueOnce(new QuotaExceededError());
    await expect(guard.canActivate(context(request))).rejects.toMatchObject({ status: 429 });
    expect(headers['Retry-After']).toBe('86400');
  } finally {
    quota.mockRestore();
    mock.mockRestore();
  }
});
