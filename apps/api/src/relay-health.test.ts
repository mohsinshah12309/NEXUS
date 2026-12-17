import { afterEach, expect, it, vi } from 'vitest';

import type { DatabaseService } from './database/database.service';
import { HealthService } from './health.service';
import { RelayHealthService } from './relay-health.service';
const service = new RelayHealthService({} as DatabaseService);
afterEach(() => {
  vi.restoreAllMocks();
});
it('shares overlapping MongoDB probes and retries one transient failure', async () => {
  const ping = vi
    .spyOn(HealthService.prototype, 'checkMongo')
    .mockResolvedValueOnce({ status: 'down', latencyMs: 1, message: 'failure' })
    .mockResolvedValue({ status: 'up', latencyMs: 1, message: 'connected' });
  const results = await Promise.all([service.checkMongo(), service.checkMongo()]);
  expect(results.map((r) => r.status)).toEqual(['up', 'up']);
  expect(ping).toHaveBeenCalledTimes(2);
});
it('reports persistent Mongo failures', async () => {
  const ping = vi
    .spyOn(HealthService.prototype, 'checkMongo')
    .mockResolvedValue({ status: 'down', latencyMs: 1, message: 'failure' });
  expect((await service.checkMongo()).status).toBe('down');
  expect(ping).toHaveBeenCalledTimes(2);
});
it('fails closed without a relay heartbeat', async () => {
  expect(
    (await service.checkTemporal({ TEMPORAL_ADDRESS: 'temporal-disabled.invalid:7233' })).status
  ).toBe('down');
});
