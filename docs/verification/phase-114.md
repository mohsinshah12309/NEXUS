# Phase 114 � distributed request rate limits

Execution routes, A2A routes and event-projection routes now apply a shared PostgreSQL limiter after authentication and authorization. Defaults are 100 requests per tenant and 60 per authenticated user/agent per fixed 60-second window. Both dimensions update in one transaction using the database clock and a tenant lock. Replica-local counters no longer govern these production routes. The old OrgRateLimitGuard remains for legacy test compatibility and is not attached to execution routes.

Denied requests return HTTP 429 with Retry-After and limit/remaining/reset headers. Missing authenticated identity returns 401; tenant headers alone are not trusted. Database failure returns a sanitized 503 rather than bypassing enforcement. Counters saturate and expired buckets are pruned in bounded batches. Fixed windows can admit bursts around a boundary; this is not a sliding-window guarantee. This phase scopes rate limits to the execution API family, not every unrelated endpoint or a network-edge DDoS service.

Validation: build passed after import fixes; 9 tests passed across the real PostgreSQL limiter integration, shared guard, HTTP authentication and existing execution API suites. Separate limiter instances shared concurrent tenant and principal counters; other tenants/principals remained isolated and expired buckets were removed. Guard tests verified Retry-After, trusted identity and fail-closed database behavior. The auth-only HTTP fixture mocks the rate guard while dedicated limiter tests exercise it; an older trace test now explicitly clears process-local traces to test its intended persisted-step fallback. Scoped lint passed with zero warnings. No new external or paid service.

VERDICT: PASS
