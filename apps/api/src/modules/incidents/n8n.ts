import { setTimeout as delay } from 'node:timers/promises';

import type { IncidentRecord } from './incidents.store';

const pending = new Map<string, Promise<void>>();

async function ready(origin: string): Promise<void> {
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(origin + '/healthz/readiness', {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok && ((await response.json()) as { status?: string }).status === 'ok') return;
      await response.body?.cancel();
    } catch {
      /* Render can serve an HTML wake page or close the first request. */
    }
    await delay(7500);
  }
  throw Error('n8n readiness timeout');
}

// Share startup probes across simultaneous events. Never retry a POST with an ambiguous outcome.
export async function notifyIncident(
  incident: Pick<IncidentRecord, 'id' | 'severity' | 'createdAt'>
): Promise<void> {
  const url = process.env['N8N_WEBHOOK_URL']?.trim();
  if (url === undefined || url === '') return;
  const endpoint = new URL(url);
  const key = process.env['N8N_WEBHOOK_SECRET']?.trim();
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.pathname !== '/webhook/nexus-incident-created' ||
    key === undefined ||
    key.length < 32
  )
    throw Error('Invalid n8n receiver configuration');
  const origin = endpoint.origin;
  if (!pending.has(origin))
    pending.set(
      origin,
      ready(origin).finally(() => {
        pending.delete(origin);
      })
    );
  await pending.get(origin);
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      'content-type': 'application/json',
      'x-nexus-hook': key,
      'idempotency-key': incident.id,
    },
    body: JSON.stringify({
      event: 'incident.created',
      incidentId: incident.id,
      severity: incident.severity,
      createdAt: incident.createdAt.toISOString(),
    }),
  });
  if (!response.ok) throw Error('n8n rejected event');
  const receipt = (await response.json()) as { incidentId?: string; event?: string };
  if (receipt.incidentId !== incident.id || receipt.event !== 'incident.created')
    throw Error('n8n receipt mismatch');
}
