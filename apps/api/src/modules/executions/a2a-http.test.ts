import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

import { Module, UnauthorizedException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { expect, it, vi } from 'vitest';
const require = createRequire(import.meta.url);
const { A2AController } = require('../../../dist/modules/executions/a2a.controller.js') as {
  A2AController: new (...args: never[]) => unknown;
};
const token = (file: string, name: string): unknown =>
  (require('../../../dist/' + file + '.js') as Record<string, unknown>)[name];
it('guards JSON-RPC over HTTP with authentication, tenant membership and execution permission', async () => {
  const organizationId = randomUUID(),
    userId = randomUUID();
  let permissions: string[] = [];
  const database = vi.fn(() => ({ pool: {} }));
  const rateGuard = token('modules/executions/shared-rate-limit.guard', 'SharedRateLimitGuard') as {
    prototype: { canActivate: () => Promise<boolean> };
  };
  const rateLimit = vi.spyOn(rateGuard.prototype, 'canActivate').mockResolvedValue(true);
  const providers = [
    ['database/database.service', 'DatabaseService', { getClient: database }],
    ['modules/temporal/temporal.service', 'TemporalService', {}],
    [
      'modules/auth/auth.service',
      'AuthService',
      {
        verifyAccessToken: async (value: string): Promise<Record<string, unknown>> => {
          if (value !== 'fixture') throw new UnauthorizedException();
          return { organizationId, userId, email: 'a@example.test', role: 'viewer' };
        },
        resolveOrganizationMembership: async (): Promise<undefined> => undefined,
      },
    ],
    [
      'modules/users/users.service',
      'UsersService',
      {
        getUserPermissions: async (): Promise<{ roles: string[]; permissions: string[] }> => ({
          roles: [],
          permissions,
        }),
      },
    ],
    [
      'modules/audit/audit.service',
      'AuditService',
      { recordPermissionDenied: async (): Promise<undefined> => undefined },
    ],
  ] as const;
  class TestModule {}
  Module({
    controllers: [A2AController],
    providers: providers.map(([file, name, useValue]) => ({
      provide: token(file, name) as never,
      useValue,
    })),
  })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();
  const send = (headers: Record<string, string>): Promise<Response> =>
    fetch(url + '/a2a', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'unsupported', params: {} }),
    });
  try {
    expect((await send({})).status).toBe(401);
    expect((await send({ Authorization: 'Bearer fixture' })).status).toBe(403);
    permissions = ['executions:write'];
    expect((await send({ Authorization: 'Bearer fixture', 'X-Org-Id': randomUUID() })).status).toBe(
      403
    );
    expect(database).not.toHaveBeenCalled();
    const success = await send({ Authorization: 'Bearer fixture', 'X-Org-Id': organizationId });
    expect(success.status).toBe(200);
    expect(success.headers.get('cache-control')).toBe('no-store');
    expect(await success.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32601, message: 'Method not found' },
    });
  } finally {
    await app.close();
    rateLimit.mockRestore();
  }
});
