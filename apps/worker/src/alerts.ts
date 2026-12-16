import { createHmac } from 'node:crypto';

import type { Pool } from 'pg';
import { z } from 'zod';

import {
  PostgresAlertStore,
  PostgresSloStore,
  errorBudget,
  createEgressFetch,
  type ReliabilityAlert,
} from '@nexus/shared';
const Targets = z
  .array(
    z
      .object({
        organizationId: z.string().uuid(),
        url: z.string().url(),
        secret: z.string().min(32),
        enabled: z.boolean().default(true),
        kinds: z
          .array(z.enum(['availability', 'latency', 'recovery']))
          .min(1)
          .max(3)
          .optional(),
        keyId: z
          .string()
          .regex(/^[a-zA-Z0-9_-]{1,48}$/)
          .default('primary'),
      })
      .strict()
  )
  .max(100)
  .refine(
    (rows) => new Set(rows.map((row) => row.organizationId.toLowerCase())).size === rows.length
  );
export function alertSender(
  raw = '[]'
): (alert: ReliabilityAlert) => Promise<'delivered' | 'inbox'> {
  const targets = Targets.parse(JSON.parse(raw));
  return async (alert) => {
    const target = targets.find((item) => item.organizationId === alert.organizationId);
    if (!target?.enabled || (target.kinds && !target.kinds.includes(alert.kind))) return 'inbox';
    const body = JSON.stringify({
      id: alert.id,
      organizationId: alert.organizationId,
      kind: alert.kind,
      createdAt: alert.createdAt,
    });
    const signature = createHmac('sha256', target.secret).update(body).digest('hex');
    const signal = AbortSignal.timeout(5000);
    const response = await Promise.race([
      createEgressFetch([new URL(target.url).origin])(target.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': alert.id,
          'x-nexus-signature': signature,
          'x-nexus-key-id': target.keyId,
        },
        body,
        signal,
      }),
      new Promise<Response>((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('Alert deadline exceeded')), {
          once: true,
        })
      ),
    ]);
    await response.body?.cancel();
    if (!response.ok) throw new Error('Alert delivery failed');
    return 'delivered';
  };
}
let tenantCursor = '';
export async function runReliabilityAlerts(pool: Pool, raw = '[]'): Promise<void> {
  const slo = new PostgresSloStore(pool),
    alerts = new PostgresAlertStore(pool);
  await slo.initialize();
  const tenants = await pool.query<{ organization_id: string }>(
    `SELECT DISTINCT organization_id FROM slo_minutes WHERE minute>=clock_timestamp()-interval '1 hour' AND organization_id::text>$1 ORDER BY organization_id LIMIT 20`,
    [tenantCursor]
  );
  tenantCursor = tenants.rows.at(-1)?.organization_id ?? '';
  for (const row of tenants.rows) {
    const [month, hour, short] = await Promise.all([
      slo.read(row.organization_id, 43200),
      slo.read(row.organization_id, 60),
      slo.read(row.organization_id, 5),
    ]);
    for (const [kind, key] of [
      ['availability', 'apiAvailability'],
      ['latency', 'apiLatency'],
      ['recovery', 'recoveryWithinFiveMinutes'],
    ] as const)
      if (errorBudget(month[key], hour[key], short[key]).status === 'burning')
        await alerts.enqueue(row.organization_id, kind);
  }
  await alerts.deliver(alertSender(raw));
}
