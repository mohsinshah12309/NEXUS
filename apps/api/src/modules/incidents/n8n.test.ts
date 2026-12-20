import { afterEach, expect, it, vi } from 'vitest';

import { notifyIncident } from './n8n';
const event = { id: 'test-event', severity: 'medium' as const, createdAt: new Date() };
function setup(): ReturnType<typeof vi.fn> {
  vi.stubEnv('N8N_WEBHOOK_URL', 'https://n8n.example/webhook/nexus-incident-created');
  vi.stubEnv('N8N_WEBHOOK_SECRET', 'x'.repeat(32));
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  return request;
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it('shares wake checks, waits for readiness and delivers minimal receipts', async () => {
  vi.useFakeTimers();
  const request = setup()
    .mockResolvedValueOnce(new Response('starting', { status: 503 }))
    .mockResolvedValueOnce(new Response('HTML'))
    .mockResolvedValueOnce(Response.json({ status: 'ok' }))
    .mockResolvedValueOnce(Response.json({ event: 'incident.created', incidentId: event.id }))
    .mockResolvedValueOnce(Response.json({ event: 'incident.created', incidentId: event.id }));
  const work = Promise.all([notifyIncident(event), notifyIncident(event)]);
  await vi.advanceTimersByTimeAsync(15001);
  await work;
  expect(request).toHaveBeenCalledTimes(5);
  expect(JSON.parse(request.mock.calls[3]?.[1].body)).toEqual({
    incidentId: event.id,
    event: 'incident.created',
    severity: 'medium',
    createdAt: event.createdAt.toISOString(),
  });
  expect(request.mock.calls[3]?.[1].redirect).toBe('error');
});
it.each([403, 200])(
  'rejects failed or mismatched acknowledgement %i without replay',
  async (status) => {
    const request = setup()
      .mockResolvedValueOnce(Response.json({ status: 'ok' }))
      .mockResolvedValueOnce(Response.json({ incidentId: 'wrong' }, { status }));
    await expect(notifyIncident(event)).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  }
);
it('blocks the reverse intake route before sending', async () => {
  const request = setup();
  vi.stubEnv('N8N_WEBHOOK_URL', 'https://n8n.example/webhook/nexus-incident-intake');
  await expect(notifyIncident(event)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
