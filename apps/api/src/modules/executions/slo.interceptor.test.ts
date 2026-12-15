import { EventEmitter } from 'node:events';

import type { ExecutionContext, CallHandler } from '@nestjs/common';
import { of } from 'rxjs';
import { expect, it, vi } from 'vitest';

import { PostgresSloStore } from '@nexus/shared';

import type { DatabaseService } from '../../database/database.service';

import { SloInterceptor } from './slo.interceptor';
it('records the trusted tenant and final response status without delaying the handler', async () => {
  const record = vi.spyOn(PostgresSloStore.prototype, 'recordHttp').mockResolvedValue(undefined);
  const db = { getClient: () => ({ pool: {} }) } as unknown as DatabaseService;
  const response = Object.assign(new EventEmitter(), { statusCode: 200 });
  const context = {
    switchToHttp: () => ({
      getRequest: (): { user: { organizationId: string }; headers: Record<string, string> } => ({
        user: { organizationId: 'trusted' },
        headers: { 'x-org-id': 'forged' },
      }),
      getResponse: (): typeof response => response,
    }),
  } as unknown as ExecutionContext;
  try {
    const interceptor = new SloInterceptor(db);
    const handler = { handle: () => of('ok') } as CallHandler;
    let output: unknown;
    interceptor.intercept(context, handler).subscribe((value) => {
      output = value;
    });
    expect(output).toBe('ok');
    expect(record).not.toHaveBeenCalled();
    response.statusCode = 503;
    response.emit('finish');
    await Promise.resolve();
    expect(record).toHaveBeenCalledWith('trusted', 503, expect.any(Number));
    response.emit('finish');
    expect(record).toHaveBeenCalledTimes(1);
  } finally {
    record.mockRestore();
  }
});
