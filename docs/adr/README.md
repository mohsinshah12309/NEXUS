# NEXUS Architecture Decision Records (ADRs)

ADRs record immutable architectural decisions and trade-offs for the NEXUS platform.

## Governance Policy (Append-Only)

- **Immutable Records:** Once accepted, ADRs under `docs/adr/` are append-only and never rewritten in place. Future changes MUST add a new superseding ADR (`006-...`) referencing the superseded record.
- **Required Sections:**
  1. `## Context`
  2. `## Decision`
  3. `## Consequences`
  4. `## Alternatives Considered`

## Index

| ADR                                 | Title                                                         | Status               | Date       |
| ----------------------------------- | ------------------------------------------------------------- | -------------------- | ---------- |
| [001](./001-temporal.md)            | Durable Agent Workflows with Temporal over BullMQ             | Accepted (Immutable) | 2026-12-04 |
| [002](./002-postgresql.md)          | PostgreSQL over MongoDB for Temporal Persistence              | Accepted (Immutable) | 2026-12-04 |
| [003](./003-agent-permissions.md)   | Isolated Agent Machine Identity vs Inherited User Permissions | Accepted (Immutable) | 2026-12-04 |
| [004](./004-event-model.md)         | Append-Only Event-Sourced Execution History                   | Accepted (Immutable) | 2026-12-04 |
| [005](./005-mongodb-vs-postgres.md) | Polyglot Persistence Split (PostgreSQL + MongoDB Atlas)       | Accepted (Immutable) | 2026-12-04 |
