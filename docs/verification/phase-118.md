# Phase 118: bounded connection backpressure

The shared PostgreSQL factory now creates a bounded pool. When all connections are occupied and the pending limit is reached, promise and callback acquisition reject immediately. This includes pool.query and Drizzle calls using the pool. PG_MAX_PENDING defaults to 40 per pool and accepts 0 through 10,000. Existing connection-acquisition deadlines still bound waiting time. API overload responses use HTTP 503, a generic DATABASE_CAPACITY envelope, and Retry-After: 1 when the capacity error reaches the global filter. Guards that already translate dependency failures retain their own 503 response.

The worker model/tool admission introduced in phase 117 already rejects excess active calls without a waiting queue. Outbox delivery claims bounded batches. This phase bounds pending database acquisition, not durable Temporal server backlog size or total deployment capacity. No hosted queue or paid service is introduced.

Validation: build, scoped zero-warning lint and 28 tests in four files passed. A real local PostgreSQL test holds the only connection, fills the one-slot wait queue, rejects promise/callback/query overflow, then proves normal query execution resumes after release. API tests verify retry headers and existing exception handling. PostgreSQL configuration regressions passed.

VERDICT: PASS
