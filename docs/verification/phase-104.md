# Phase 104: Consented, expiring agent memory

POST /knowledge/memory requires settings:write, consent=true, agentId, executionId, content, resources and retentionSeconds (60 seconds through 30 days). An atomic source check requires a non-deleted execution belonging to that tenant and agent. The stored record captures the consenting user/time, source execution, agent and expiration. Memory uses the existing redacted local embedding pipeline and resource ACLs.

Worker retrieval includes memory only for its trusted active agent, with expiration checked in both candidate and final authorization queries. Ordinary knowledge updates cannot strip memory metadata to bypass expiration. DELETE /knowledge/:id?version=1 revokes consent by deleting the record and all chunks. Expired memory is excluded immediately by database time and physically purged during retrieval, reads or memory creation; DELETE /knowledge/memory/expired provides explicit maintenance. An idle database retains expired rows until an operation or maintenance call occurs; no always-running free background job is claimed.

Verification: workspace build and four tests across real PostgreSQL memory/retrieval and worker adapter wiring passed. Covered absent consent, excessive retention, cross-tenant source rejection, agent isolation, conversion prevention, expiry cleanup and explicit forgetting. Scoped lint passed with zero warnings. No deployment or push.

VERDICT: PASS
