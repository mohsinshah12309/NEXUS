# Phase 72: truthful incident outcomes

Implemented 2026-12-12 on top of the pre-existing worker changes in this checkout.

The workflow returns blocked, compensated, failed, or recovery_unverified instead of unconditionally claiming completion. Completion requires an execution-agent success and positive configured HTTP readiness checks for every affected service. Compensation is not recovery.

RECOVERY_HEALTH_TARGETS_JSON is an operator-controlled JSON array of organizationId, service and HTTPS url records. Each readiness endpoint must return 2xx only when healthy. Targets must not be derived from incident input. Redirects are rejected, checks have five-second timeouts, and one incident is limited to 20 distinct services. Missing targets or an empty service set yield unverified. The worker stores evidence with the activity result, so replay returns the original observation, not a fresh health measurement.

Rollout: deploy the activity implementation before workflows that consume recoveryEvidence. The incident-outcome-integrity-v1 Temporal patch retains the old activity command sequence for prior histories. Historical results without evidence are unverified. Keep the patch until all older histories finish; verify real history replay before production rollout.

Observed checks:

- Worker and recovery regression suite: 2 files, 28 tests passed.
- Baseline: worker, health, MCP and documentation suite: 4 files, 27 tests passed.
- Baseline TypeScript: passed. Post-change TypeScript and full workspace build: passed.

A live local Temporal test ran completed and blocked workflows on an isolated queue and replayed both recorded histories successfully. Activities in that test are deterministic fixtures. HTTP probe behavior is covered with a fake transport. Production health endpoints, production historical replay, deployment, and remaining production phases are not verified by these results. This phase does not claim exactly-once side effects or production readiness.

Final affected regression run: 10 files, 50 tests passed, including live Temporal outcome execution and history replay. Scoped ESLint passed with zero warnings. VERDICT: PASS for the implemented phase scope.
