# ADR-004: Append-Only Event-Sourced Execution History

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-04

## Context

Debugging autonomous agent failures, verifying idempotency guarantees, inspecting approval timestamps, and supporting deterministic step replay require a complete chronological record of what happened during every execution step. Mutating step rows in place destroys forensic evidence.

## Decision

Persist execution telemetry as an **immutable append-only step stream** (`execution_steps` table in PostgreSQL with `stepOrder`, `input`, `output`, `tokensUsed`, `costUsd`, `idempotencyKey`, and OpenTelemetry spans in `TraceStore`), supporting timeline inspection, checkpoint resume, LIFO compensation (`ExecutionAgent`), and 90-day soft-delete retention pruning (`deletedAt`).

## Consequences

- Operators and auditors can inspect exact execution inputs/outputs, approval wait durations, and trace waterfalls post-mortem.
- Replays preserve original step order and regenerate fresh idempotency keys only from the chosen checkpoint forward.
- Append-only growth necessitates scheduled retention pruning and indexed `(organizationId, createdAt)` keyset queries.

## Alternatives Considered

1. **Mutable execution status blob (`status` + `lastError` only):** Loses intermediate tool inputs/outputs and breaks step-by-step replay & cost attribution.
2. **Ephemeral console stdout logs:** Unqueryable by API Explorer (`/executions/search`) and lost across container restarts.
