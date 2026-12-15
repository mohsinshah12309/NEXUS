import type { PostgresLeaseStore } from '@nexus/shared';
export async function runLeaseMaintenance(leases: PostgresLeaseStore): Promise<number> {
  const lease = await leases.acquire('maintenance:expired-rate-buckets');
  if (lease === null) return 0;
  try {
    return await leases.withFence(lease, async (db) => {
      const exists = await db.query<{ name: string | null }>(
        "SELECT to_regclass('request_rate_buckets')::text AS name"
      );
      if (exists.rows[0]?.name == null) return 0;
      const result = await db.query(
        `DELETE FROM request_rate_buckets WHERE ctid IN (SELECT ctid FROM request_rate_buckets WHERE expires_at<clock_timestamp() LIMIT 1000 FOR UPDATE SKIP LOCKED)`
      );
      return result.rowCount ?? 0;
    });
  } finally {
    await leases.release(lease);
  }
}
