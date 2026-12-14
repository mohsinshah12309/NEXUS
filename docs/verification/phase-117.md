# Phase 117: tenant and workload bulkheads

The runtime worker now shares a bounded concurrency controller between its model and tool wrappers. Model and tool pools reserve separate capacity, while per-tenant limits apply across both. Admission happens before provider accounting and tool invocation. Tool authorization stays outside the admission wrapper. Saturation fails immediately; there is no unbounded waiting queue. Counters release on actual settlement, including failure, and pre-aborted model requests never enter. Canceling a still-running operation does not incorrectly free its slot.

NEXUS_BULKHEAD_JSON defaults to two active calls per tenant and four each for model and tool work. Limits apply per worker process; fleet-wide request and daily quota enforcement remain PostgreSQL-backed. Capacity fairness is admission-based, not a guarantee of equal scheduling. No service or API key is added.

Validation: build, zero-warning scoped lint and 30 tests in six affected files passed. Tests cover tenant rejection before invocation, reserved workload capacity, total saturation, cancellation, failure cleanup, absent tenant context, tool retry classification and affected worker/evaluation regressions. A compiler error introduced by import autofix was corrected before final validation.

VERDICT: PASS
