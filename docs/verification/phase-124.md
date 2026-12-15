# Phase 124: error budgets and multi-window burn

The protected GET /api/v1/executions/reliability/slo/error-budget endpoint calculates availability, latency and recovery budgets from observed 30-day totals and one-hour/five-minute windows. It reports allowed/observed bad events, remaining capacity, overruns, consumed fraction and both burn rates. Rapid burn requires both windows at least 14.4 times the target error rate. Exhausted monthly budgets remain exhausted when immediate burn recovers. Any window below 100 samples yields insufficient_data; missing ratios remain null. Inputs and consistent targets are validated.

Validation: build, zero-warning scoped lint and four tests across three files passed after final edits. Coverage includes empty windows, low volume, simultaneous versus single-window burn, budget exhaustion, nonnegative remaining units, mismatched targets, tenant-isolated persisted observations and trusted response recording.

Limits: budgets describe observed events and inherit phase 123 coverage limits. HTTP windows use minute buckets; current partial minutes and separate reads can cause small boundary differences. Recovery windows use persisted step timestamps. Thresholds are engineering defaults, not contractual commitments. No paid monitoring service is added.

VERDICT: PASS
