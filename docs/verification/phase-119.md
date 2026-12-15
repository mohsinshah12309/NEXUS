# Phase 119: bounded worker replicas and draining

Worker startup assigns a unique host/process/random identity and bounds activity/local-activity execution to WORKER_ACTIVITY_SLOTS (default 8, range 2-100). Workflow-task capacity is 8. WORKER_DRAIN_MS defaults to 30 seconds; forced shutdown follows 10 seconds later. Existing SIGTERM/SIGINT handling stops polling and waits for drain before closing dependencies. Start multiple separate worker processes with the same Temporal namespace/task queue and database; replicas must share service identity trust, policies and quota configuration. No cloud worker or paid service is required for local scaling.

Validation: build, zero-warning scoped lint and 14 tests across three files passed. The real local Temporal test starts two separate processes, drains the first with an active incident activity, completes that workflow on the remaining replica, then completes another workflow. Both triage effects are observed once. Configuration and existing worker regressions passed. The first test design incorrectly shared a Temporal SDK runtime and failed; the corrected process-based test matches supported deployment topology.

Limits: fixture activities exercise orchestration and drain, not real external side effects or an exactly-once guarantee under crashes. Existing operation journals remain responsible for mutation idempotency. Process shutdown deadlines cannot cancel an external operation already accepted by another service. Free local replicas require a running host; no always-on hosting claim is made. Deployment remains pending.

VERDICT: PASS
