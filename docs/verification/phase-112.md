# Phase 112 � tenant-scoped CQRS projections

Execution event read models rebuild from immutable source events and store their source version. Reads report projected state, sourceVersion, lag in sequence positions, and last rebuild time. Tenant identifiers scope every source and projection query. Concurrent rebuilds serialize with aggregate appends and cannot regress a newer read model. Rebuild reads use the existing transaction connection, avoiding connection-pool starvation under concurrent locks.

Authenticated endpoints: GET /api/v1/executions/:executionId/event-state requires executions:read; POST .../event-state/rebuild requires executions:write. Both use existing authentication/tenant/permission guards, UUID validation and no-store responses. Missing event streams return 404. These endpoints expose the event-backed read model; legacy executions without events are not fabricated into it. Automatic delivery is the next outbox phase.

Validation: build passed; 3 tests in 3 files passed for real PostgreSQL projection/event-store regressions and the existing HTTP authentication regression. Projection tests prove initial lag, measured lag after appends, eight concurrent rebuilds with a two-connection pool, cross-tenant isolation, delete-and-rebuild equivalence, and rejection of corrupted source events without replacing valid state. Scoped ESLint passed with zero warnings. An invalid type-only import introduced by lint autofix was corrected, followed by fresh lint, build and tests. No paid services used.

VERDICT: PASS
