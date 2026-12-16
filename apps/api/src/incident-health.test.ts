import { it, expect, vi } from 'vitest';

import { HealthService } from './health.service';
import { IncidentHealthController } from './incident-health.controller';
it('reports optional outages and rejects required failures', async () => {
  const h = new HealthService();
  const up = { status: 'up' as const, latencyMs: 1 };
  const pg = vi.spyOn(h, 'checkPostgres').mockResolvedValue(up);
  const temporal = vi.spyOn(h, 'checkTemporal').mockResolvedValue(up);
  vi.spyOn(h, 'checkMongo').mockResolvedValue(up);
  const llm = vi.spyOn(h, 'checkLLM').mockResolvedValue(up);
  const c = new IncidentHealthController(h);
  expect((await c.incident()).status).toBe('ok');
  llm.mockRejectedValue(Error('private'));
  expect((await c.incident()).status).toBe('degraded');
  pg.mockRejectedValueOnce(Error('private'));
  await expect(c.incident()).rejects.toMatchObject({ status: 503 });
  temporal.mockResolvedValueOnce({ ...up, status: 'unconfigured' });
  await expect(c.incident()).rejects.toMatchObject({ status: 503 });
});
it('bounds stalled readiness and keeps liveness independent', async () => {
  vi.useFakeTimers();
  try {
    const h = new HealthService();
    const stalled = vi
      .spyOn(h, 'checkPostgres')
      .mockImplementation(() => new Promise(() => undefined));
    const up = { status: 'up' as const, latencyMs: 1 };
    vi.spyOn(h, 'checkMongo').mockResolvedValue(up);
    vi.spyOn(h, 'checkTemporal').mockResolvedValue(up);
    vi.spyOn(h, 'checkLLM').mockResolvedValue(up);
    const c = new IncidentHealthController(h);
    expect(c.live()).toEqual({ status: 'alive' });
    expect(stalled).not.toHaveBeenCalled();
    const result = expect(c.incident()).rejects.toMatchObject({ status: 503 });
    await vi.advanceTimersByTimeAsync(3000);
    await result;
    stalled.mockResolvedValue(up);
    expect((await c.incident()).status).toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
