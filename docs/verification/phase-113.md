# Phase 113 � transactional outbox and worker relay

A2A task admission and observed lifecycle changes now commit their application state, immutable events and outbox intents in the same PostgreSQL transaction. A failed outbox write rolls back the task claim before Temporal is called. Task state cannot regress when concurrent polling returns stale observations. A fast completed workflow records the required running transition before completion; that transition is inferred from Temporal completion, not a separate polling observation. Existing terminal A2A tasks and legacy non-A2A executions are not automatically backfilled.

The standalone worker runs a bounded relay alongside Temporal when DATABASE_URL is configured. Each cycle selects up to 20 pending tenants and 20 events per tenant; polling pauses five seconds between cycles. Multiple workers claim with SKIP LOCKED, expiring leases and token-fenced acknowledgments. Delivery is at least once. Consumer inbox insertion and projection updates share a transaction; a crash after consumer commit but before acknowledgment cannot repeat that database effect. Arbitrary external side effects do not acquire exactly-once guarantees from this mechanism. Projection consumption rebuilds from the current source, so out-of-order event delivery cannot regress it.

Relay failures retain pending work and emit a sanitized error. Graceful shutdown aborts polling and closes its pool. This uses the existing PostgreSQL service and worker, without a paid broker. Poison events remain pending for operator diagnosis; automatic retry exhaustion, pruning and alerts are not claimed in this phase.

Validation:

- Build passed after the final source fixes.
- Six tests across five files passed: outbox, A2A, event store, projection, and HTTP authentication regressions.
- Real PostgreSQL tests cover state/event/outbox rollback, racing claims, lease expiry, stale-lease acknowledgment rejection, consumer rollback, redelivery after consumer commit, inbox deduplication, and actual worker batch delivery with zero projection lag.
- Injecting an outbox trigger failure into the actual A2A path left no task claim and made no Temporal start call.
- Scoped ESLint passed with zero warnings after correcting import groups and an explicit nullable environment check.

VERDICT: PASS
