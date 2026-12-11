# Phase 74: durable operation admission

Mutating remediation activities reserve a tenant-scoped operation key in PostgreSQL before invoking the executor. The journal stores an input fingerprint, owner token and canonical completed result. A completed journal result repairs interrupted checkpoint writes without invoking the executor again. In-memory mode implements the same protocol for local tests but is not durable across processes.

An existing unfinished claim is active or ambiguous. It returns non-retryable NexusOperationInDoubt; there is no lease expiry or automatic takeover. This intentionally favors avoiding duplicate actions over automatic recovery when an external response was lost. Read-only stages retain retry behavior. The protocol is at-most-once admission per retained key, not a distributed exactly-once transaction with external providers.

Operator recovery: inspect the Temporal history and provider audit records using the execution/operation key. Do not delete a claim or retry under a new key while the original worker/action may still be running. If the action happened, retain the claim and record provider evidence; investigate/verify the resulting service state separately. If it definitely did not happen, terminate the old execution and confirm its worker has stopped before authorizing a new execution. A provider supporting native idempotency can support a future reconciler without this manual step.

Retention: do not prune journal rows while related Temporal histories or external replay windows remain valid. Initialize schema before admitting multiple replicas on a new database. Existing completed checkpoints are adopted into the journal without repeating their actions; their historical input was not fingerprinted.

Validation on 2026-12-12:

- 13 files, 64 tests passed, including the local PostgreSQL journal test and Temporal execution/replay test.
- 20-way unit concurrency and 12-way independent PostgreSQL store concurrency invoke the effect once.
- Injected lost response leaves an unresolved intent and blocks repeat invocation.
- Failed checkpoint persistence is repaired from the completed journal.
- Payload changes, tenant mismatches, unsupported stores and stale owners are denied.
- Full workspace build and scoped ESLint with zero warnings passed.

The controlled external-effect fixture is a separate PostgreSQL table. This verifies the journal protocol, not any future Render/Kubernetes adapter's own delivery semantics. No production deployment or push performed.

VERDICT: PASS
