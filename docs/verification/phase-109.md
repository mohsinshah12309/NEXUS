# Phase 109 � authenticated A2A task protocol

Implemented the explicitly bounded A2A 0.3.0 JSON-RPC subset: `message/send`, `tasks/get`, and `tasks/cancel`. Authenticated discovery is `GET /api/v1/a2a/agent-card`; set `A2A_PUBLIC_ENDPOINT` to the externally reachable HTTPS `/api/v1/a2a` URL. Discovery requires executions:read; all RPC methods require executions:write. The existing JWT/OIDC/API-key and organization membership guards apply. No new paid service or API key is required.

Submit one user data part containing an existing pending executionId and incidentId. Both must belong to the authenticated tenant, be linked, and use an active production agent. A durable PostgreSQL claim prevents duplicate submission; the trusted agent identity reaches the existing signed Temporal workflow. Temporal rejects duplicate workflow IDs. Polling and cancellation resolve only tenant-owned task mappings. Canceled and terminal states persist. A workflow that completed with recovery_unverified is a failed task, not success. Cancellation acknowledgment alone does not claim the workflow stopped: a running workflow remains working with cancellationRequested=true.

Unknown starts are deliberately not reissued. If the API crashes after claiming but before starting, status returns an unavailable error until operator reconciliation; do not delete the claim and blindly retry. This phase favors duplicate-effect safety over automatic recovery of that narrow window. Existing checkpoint/operation-journal protections still apply. Terminal records are retained; no automatic task expiry is introduced.

This is a constrained interoperability surface, not full A2A certification: no streaming, push notifications, continuation/multiturn, arbitrary file inputs, history or artifact export. The server advertises those limits. Invalid JSON is handled by the existing HTTP parser; parsed RPC validation has JSON-RPC error envelopes. See https://a2a-protocol.org/v0.3.0/specification/.

Validation:

- `npm run build` � passed.
- `NEXUS_LOCAL_POSTGRES_TEST=1 npm exec vitest -- run tests/integration/a2a.integration.test.ts apps/api/src/modules/executions/a2a-http.test.ts apps/api/src/modules/temporal/temporal-tracing.test.ts --maxWorkers=2` � 4 tests passed, 3 files. Real PostgreSQL isolated schema; actual HTTP with real auth and permission guards backed by deterministic identity fixtures. Workflow state/start/cancel transport is a fake adapter, not a live Temporal cancellation claim.
- Expanded Temporal adapter test � passed, verifying REJECT_DUPLICATE and agent identity forwarding.
- Scoped ESLint with `--max-warnings 0`, and commit hook type-check � required before commit.
- Fixed initial fixture quoting failure and explicit-return annotation warnings before final validation.

VERDICT: PASS
