# Phase 77: runtime policy enforcement

Every runtime agent tool call now checks the current PostgreSQL agent registration, tenant, tool grants, resource scope, explicit denials, active organization policies and required stored approval. Missing authority, deleted/inactive agents, expired/revoked approvals and authority-store failures deny execution. Diagnostic stages cannot invoke mutating tools. Concurrent activities carry isolated authorization contexts.

Execution and compensation use the guarded registry. A denied first action produces a blocked outcome without claiming successful compensation. The default worker now starts the real agent activity implementation. Tests explicitly inject test grants; production has no permissive fallback.

Observed verification:

- 106 tests passed across 20 affected test files, including live local PostgreSQL authorization/revocation checks and Temporal approval/recovery integration tests.
- Workspace build passed. Scoped zero-warning ESLint and commit hooks check the final staged change.
- Regression coverage includes cross-tenant calls, explicit resource denial, revoked approvals, authority outage, concurrent context isolation, diagnostic mutation denial and blocked execution outcomes.

Configure persisted agent scopes as resource:<service> (or an explicitly granted resource:*). Runbook reads require resource:runbooks. Irreversible and double-approval tools remain denied until their stronger approval protocol exists. Approval checks precede external effects; no cross-system atomic revocation guarantee is claimed. Built-in tool adapters still provide dry-run responses; real configured transports and diagnostic sources are phases 78 and 79. No deployment or push.

VERDICT: PASS
