# Phase 73: durable activity retries

The workflow and worker now share a workflow-safe retry policy: five attempts, one-second initial delay, exponential backoff of two, 30-second attempt timeout, and five-minute overall scheduling deadline.

Missing investigation or remediation-plan input and invalidated/unapproved remediation plans now raise explicit non-retryable Temporal application failures. Transient infrastructure failures retain their original errors and remain eligible for Temporal retries. npm start and npm run dev in the worker workspace now run main, the standalone process entrypoint, rather than index, the exports module.

Observed validation on 2026-12-12:

- Affected tests: 11 files, 57 tests passed.
- Local Temporal: transient failure executed twice and succeeded; permanent denial executed once and failed. Completed and blocked branches also passed. All four histories replayed successfully.
- Permanent-policy tests verify that the executor is not called for pending, rejected, expired or revoked approval.

The local Temporal integration test uses deterministic activity fixtures. It does not establish production tool correctness, exactly-once external effects, real-provider quality, worker crash recovery or production deployment readiness. Those remain separate phase requirements.

Full workspace build and TypeScript validation passed. Initial lint found an extra blank line in the workflow imports; this was corrected before the commit gate.
