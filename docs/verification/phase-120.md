# Phase 120: fenced PostgreSQL leases

PostgreSQL leases use database time, random owners and monotonically increasing fencing tokens. Acquisition is an atomic conditional upsert; renewal requires a current unexpired owner/token, and release cannot unlock a successor. withFence locks the lease row, checks ownership and expiry before work and again before commit, and rolls back on failure. SQL statements have a ten-second deadline. Lease rows retain tokens across releases.

The worker relay uses fenced maintenance to remove at most 1,000 expired rate-limit buckets per cycle. Concurrent replicas can contend safely while event delivery retains its existing per-event claim protocol. No new service is required.

Validation: scoped zero-warning lint, build and 20 tests across all 19 opt-in PostgreSQL integration files passed. New coverage checks concurrent contenders, failover after expiry, increasing tokens, stale release/renew rejection, blocked stale callbacks, rollback of writes when expiry is detected before commit, and bounded maintenance that preserves live buckets.

Limits: fencing protects database writes made through the provided transaction. It does not fence arbitrary external HTTP calls or work performed on other connections. Callbacks must not perform external side effects. Database availability remains required; no cross-region leader service is claimed.

VERDICT: PASS
