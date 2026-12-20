import { it, expect, vi } from 'vitest';

import type { ApprovalsStore } from './modules/approvals/approvals.store';
import type { IncidentsStore } from './modules/incidents/incidents.store';
import type { UsersService } from './modules/users/users.service';
import { SessionDashboard } from './session-dashboard';

it('enforces permissions before reading a session snapshot and scopes both queries', async () => {
  const perms = vi
    .fn()
    .mockResolvedValueOnce({ permissions: [] })
    .mockResolvedValue({ permissions: ['executions:read'] });
  const jobs = vi
    .fn()
    .mockResolvedValue([{ id: 'i', title: 'demo', metadata: { internal: true } }]);
  const pending = vi.fn().mockResolvedValue([
    { id: 'elapsed', expiresAt: new Date(0) },
    {
      id: 'current',
      expiresAt: new Date(Date.now() + 60000),
      context: { evidence: [], system: 'fixture', internal: true },
    },
  ]);
  const service = new SessionDashboard(
    { getUserPermissions: perms } as unknown as UsersService,
    { listIncidentsScoped: jobs } as unknown as IncidentsStore,
    { listPendingApprovalsScoped: pending } as unknown as ApprovalsStore
  );
  expect(await service.read('org', 'user')).toBeUndefined();
  expect(jobs).not.toHaveBeenCalled();
  expect(pending).not.toHaveBeenCalled();
  const data = await service.read('org', 'user');
  expect(perms).toHaveBeenCalledWith('org', 'user');
  expect(jobs).toHaveBeenCalledWith('org');
  expect(pending).toHaveBeenCalledWith('org');
  expect(data?.pending.map((p) => p.id)).toEqual(['current']);
  expect(JSON.stringify(data)).not.toContain('internal');
});
