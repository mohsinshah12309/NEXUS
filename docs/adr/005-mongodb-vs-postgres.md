# ADR-005: Polyglot Persistence Split (PostgreSQL + MongoDB Atlas)

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-04

## Context

NEXUS manages both strictly relational multi-tenant data with foreign-key invariants (organizations, users, RBAC roles, budgets, agents, releases, executions) and high-volume semi-structured operational payloads (unbounded agent prompt logs, idempotency TTL documents, raw trace attributes).

## Decision

Adopt **polyglot persistence**:

- **PostgreSQL (Supabase + Drizzle ORM):** System of record for multi-tenant entities, RBAC, cost/budget limits, evaluation runs, canary deployments, releases, and transactional execution history.
- **MongoDB Atlas (M0 Free Tier):** Document store for unstructured agent interaction logs, TTL-indexed ephemeral caches/idempotency records, and audit log mirroring via `MongoRepository`.

## Consequences

- Strict schema enforcement and transactional integrity protect billing, budgets, approvals, and RBAC.
- Document logs scale flexibly without schema migrations for arbitrary tool trace metadata.
- Cross-store operations must treat PostgreSQL as authoritative for financial and authorization state.

## Alternatives Considered

1. **PostgreSQL-only (heavy `jsonb` for all logs):** Viable at small scale, increases primary WAL churn under verbose trace logging on free-tier storage.
2. **MongoDB-only:** Lacks Drizzle compile-time SQL relational joins, check constraints, and upstream Temporal persistence support.
