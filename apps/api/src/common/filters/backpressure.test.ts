import type { ArgumentsHost } from '@nestjs/common';
import { expect, it, vi } from 'vitest';

import { DatabaseCapacityError } from '@nexus/shared';

import { GlobalExceptionFilter } from './global-exception.filter';
it('returns a bounded retry hint for database saturation', () => {
  const json = vi.fn(),
    setHeader = vi.fn(),
    status = vi.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getRequest: (): { requestId: string } => ({ requestId: 'test' }),
      getResponse: (): {
        json: typeof json;
        status: typeof status;
        setHeader: typeof setHeader;
      } => ({ json, status, setHeader }),
    }),
  } as unknown as ArgumentsHost;
  new GlobalExceptionFilter().catch(new DatabaseCapacityError(), host);
  expect(status).toHaveBeenCalledWith(503);
  expect(setHeader).toHaveBeenCalledWith('Retry-After', '1');
  expect(json).toHaveBeenCalledWith({
    status: 'error',
    message: 'Database temporarily at capacity',
    code: 'DATABASE_CAPACITY',
    requestId: 'test',
  });
});
