# Phase 128: cross-replica transaction concurrency

Added a real local PostgreSQL contention test using two independent pools and 64 simultaneous retries across two tenants. Quota reservation, immutable event append and outbox creation share each transaction. Exact retries leave one quota unit, event and delivery intent per tenant even when execution/event identities are reused across tenants. Injected rollback leaves no event or reservation, and a subsequent retry succeeds.

Validation: scoped zero-warning lint and three integration tests passed, including quota and outbox regressions. A verification rerun initially failed with ECONNREFUSED because Docker had stopped; Docker Desktop was restarted, pg_isready confirmed the local database accepted connections, and all three tests passed again before commit.

Scope: tests target 127.0.0.1:5432/nexus_relational with unique temporary schemas, not the Supabase URL configured in .env. This proves the exercised local transaction invariants, not hosted connectivity or exactly-once external side effects. Test schemas are removed afterwards.

VERDICT: PASS
