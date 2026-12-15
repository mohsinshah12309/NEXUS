import { setTimeout as delay } from 'node:timers/promises';

import {
  PostgresLeaseStore,
  PostgresEventStore,
  PostgresEventOutbox,
  PostgresEventProjection,
  createPostgresClient,
  getPostgresConfigFromEnv,
  type PostgresClientHandle,
} from '@nexus/shared';

import { runReliabilityAlerts } from './alerts';
import { runLeaseMaintenance } from './maintenance';
export async function relayEventBatch(
  outbox: PostgresEventOutbox,
  projection: PostgresEventProjection
): Promise<number> {
  await outbox.initialize();
  await projection.initialize();
  let delivered = 0;
  for (const org of await outbox.pendingOrganizations(20)) {
    for (const lease of await outbox.claim(org, 20)) {
      await outbox.consume(lease, 'execution-projection-v1', async (db, event): Promise<void> => {
        await projection.rebuildInTransaction(db, event.organizationId, event.aggregateId);
      });
      if (await outbox.acknowledge(lease)) delivered++;
    }
  }
  return delivered;
}
export async function runEventRelay(
  signal: AbortSignal,
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<void> {
  if ((env['DATABASE_URL']?.trim() ?? '').length === 0) return;
  let client: PostgresClientHandle | undefined;
  let leases: PostgresLeaseStore | undefined;
  let outbox: PostgresEventOutbox | undefined, projection: PostgresEventProjection | undefined;
  try {
    while (!signal.aborted) {
      try {
        if (client === undefined) {
          client = createPostgresClient({
            ...getPostgresConfigFromEnv(env, 'relational'),
            maxConnections: 4,
            minConnections: 0,
          });
          leases = new PostgresLeaseStore(client.pool);
          const events = new PostgresEventStore(client.pool);
          outbox = new PostgresEventOutbox(events);
          projection = new PostgresEventProjection(events);
        }
        if (outbox !== undefined && projection !== undefined)
          await relayEventBatch(outbox, projection);
        if (leases !== undefined) await runLeaseMaintenance(leases);
        if (client !== undefined)
          await runReliabilityAlerts(client.pool, env['ALERT_WEBHOOKS_JSON'] ?? '[]');
      } catch {
        // eslint-disable-next-line no-console
        console.error('Event outbox relay cycle failed; pending leases remain retryable');
      }
      await delay(5000, undefined, { signal }).catch(() => undefined);
    }
  } finally {
    await client?.pool.end();
  }
}
