# ADR-008: Event Sourcing, CQRS Projections, Outbox, and Resilience Controls

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-18

## Context

Incident executions span asynchronous Temporal workflows, PostgreSQL relational state, and external webhooks/LLM providers. Direct synchronous coupling causes lost events on crashes and cascading failures when an LLM provider or database slows down.

## Decision

1. **Event Sourcing & Transactional Outbox:** Domain events (`packages/shared/src/domain-events.ts`) persist atomically with state mutations in PostgreSQL and are relayed idempotently by `apps/worker/src/event-relay.ts`.
2. **CQRS Read Projections & Caching:** Dashboard queries read from optimized projections with tenant-scoped cache keys and bounded TTLs (`report-cache.ts`).
3. **Resilience Primitives:** External LLM and tool calls are protected by `CircuitBreaker` (closed/open/half-open), per-tenant `Bulkhead` concurrency pools, sliding-window `Throttler` / quota enforcement, and bounded queue backpressure.

## Consequences

- Worker restarts or transient DB blips do not drop domain events or double-charge tenant budgets.
- Operators can monitor SLO burn rates (`slo.controller.ts`) and replay deterministic Temporal histories.

## Alternatives Considered

1. **Best-effort synchronous webhook/event calls inside API controllers:** Drops events on transient outages and blocks HTTP request latency.
2. **Unbounded retries without circuit breakers:** Amplifies cascading failures against degraded LLM or external endpoints.
