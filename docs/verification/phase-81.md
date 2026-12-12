# Phase 81: provider usage and versioned costs

Implemented a durable per-attempt usage ledger with immutable completion binding, idempotent totals, retained price versions and explicit pending/unpriced/estimated counts. Configured primary and fallback providers are metered separately. The authenticated cost API exposes tenant-scoped ledger totals without conflating unknown charges with zero. Provider-reported usage is distinguished from token estimates. Investigation input/output and combined RCA/planner summaries are corrected; tool serialization estimates are excluded from LLM usage.

Observed validation:

- Initial affected suite: 127 tests passed, including existing cost-service regressions.
- Final accounting changes: 126 tests passed across 20 worker, AI core, agent-runtime and PostgreSQL integration files.
- All 8 focused accounting tests passed after adding checkpoint replay coverage.
- Live PostgreSQL: concurrent duplicate completions count once; a second ledger instance sees persisted totals; conflicting price/tenant rewrites fail; API totals preserve pending/unpriced status and tenant isolation.
- Workspace build and scoped zero-warning lint passed before the final added replay test; commit hooks validate staged changes.

See docs/provider-usage.md for price configuration, API fields and reconciliation limits. The new ledger is separate from the legacy manually recorded costs; no fabricated invoices or live paid provider calls were used. No deployment or push.

VERDICT: PASS
