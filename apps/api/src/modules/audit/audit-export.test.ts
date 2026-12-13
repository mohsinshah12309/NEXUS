import { createHash } from 'node:crypto';

import { expect, it, vi } from 'vitest';

import { asOrganizationId, asUserId } from '@nexus/shared';

import { AuditService } from './audit.service';
import type { AuditStore, AuditLogRecord } from './audit.store';
const actor = {
  userId: asUserId('user'),
  organizationId: asOrganizationId('org'),
  email: 'admin@example.test',
  role: 'admin' as const,
};
const record: AuditLogRecord = {
  id: 'event',
  organizationId: 'org',
  actorUserId: 'user',
  actorEmail: 'person@example.test',
  action: 'denied',
  resource: 'tool',
  requiredPermission: null,
  outcome: 'denied',
  reason: 'password=private',
  requestId: null,
  ipAddress: '10.0.0.1',
  createdAt: new Date(),
};
it('exports only scoped redacted records with checksum and durable access logging', async () => {
  const store = {
    listAuditLogsScoped: vi.fn().mockResolvedValue([record]),
    insertAuditLog: vi.fn().mockResolvedValue({ ...record, id: 'access' }),
  } as unknown as AuditStore;
  const bundle = await new AuditService(store).exportEvidence(actor);
  expect(store.listAuditLogsScoped).toHaveBeenCalledWith('org', 200);
  expect(bundle.manifest.accessEventId).toBe('access');
  expect(bundle.manifest.sha256).toBe(
    createHash('sha256').update(JSON.stringify(bundle.records)).digest('hex')
  );
  for (const value of ['person@example.test', 'password=private', '10.0.0.1'])
    expect(JSON.stringify(bundle.records)).not.toContain(value);
  expect(store.insertAuditLog).toHaveBeenCalledWith(
    expect.objectContaining({ organizationId: 'org', action: 'audit.export' })
  );
});
it('fails closed on tenant leakage or access-log failure and marks capped exports incomplete', async () => {
  const store = {
    listAuditLogsScoped: vi.fn().mockResolvedValue([{ ...record, organizationId: 'other' }]),
    insertAuditLog: vi.fn(),
  } as unknown as AuditStore;
  const service = new AuditService(store);
  await expect(service.exportEvidence(actor)).rejects.toThrow('tenant');
  vi.mocked(store.listAuditLogsScoped).mockResolvedValue(Array.from({ length: 200 }, () => record));
  vi.mocked(store.insertAuditLog).mockResolvedValue(record);
  expect((await service.exportEvidence(actor)).manifest.complete).toBe(false);
  vi.mocked(store.insertAuditLog).mockRejectedValue(new Error('database unavailable'));
  await expect(service.exportEvidence(actor)).rejects.toThrow('database unavailable');
});
