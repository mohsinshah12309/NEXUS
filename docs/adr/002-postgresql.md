# ADR-002: PostgreSQL over MongoDB for Temporal Persistence

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-04

## Context

Self-hosted Temporal clusters require a strongly consistent persistence backend capable of ACID transactions, shard fencing, visibility indexing, and predictable schema migrations. Our stack already uses PostgreSQL (Supabase) for relational platform state (`organizations`, `users`, `agents`, `executions`).

## Decision

Configure **PostgreSQL** (`nexus_temporal` database alongside `nexus_relational`) as the official persistence store for Temporal (`temporalio/auto-setup` with `DB=postgres12`), using `drizzle-orm` strictly for application schemas in `nexus_relational`.

## Consequences

- Temporal leverages mature PostgreSQL transactional locking and official upstream schema support (`postgres12` plugin).
- Single relational backup/recovery boundary simplifies disaster recovery alongside application tables.
- Local development and Render/Oracle Cloud hosting share identical Temporal PostgreSQL bootstrap configuration.

## Alternatives Considered

1. **Cassandra:** High operational complexity and memory overhead outside free/lightweight tier budgets.
2. **MongoDB for Temporal state:** Not natively supported by upstream Temporal server without unsupported third-party plugins.
