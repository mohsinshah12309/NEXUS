# Phase 103: Permission-aware worker retrieval

The real PostgreSQL-backed worker now wires read-runbooks to the knowledge store, inside its existing tool authorization wrapper. Retrieval uses the active workflow tenant and incident services, never a model-supplied tenant or resource list. Current persisted agent grants must include read-runbooks, resource:runbooks (or resource:*) and the incident service resources. Current organization policies and approval requirements are re-evaluated for retrieval.

PostgreSQL filters tenant and the entire document resource ACL before loading candidate content. Local cosine ranking considers at most 100 eligible documents and returns at most 20 chunks. Current grants and document ACL/version are re-read before context assembly; revoked grants, changed documents and deleted records are omitted. There is no retrieval cache. The existing agent sanitization wraps evidence as untrusted data. Explicit operator-configured MCP overrides retain their separate adapter behavior.

Verification: workspace build and 18 tests passed across PostgreSQL ingestion/retrieval, worker wiring and runtime authorization. Tests cover cross-tenant/private documents, grant revocation between reads, document ACL changes during retrieval, missing trusted tenant and missing runbooks scope. Scoped lint passed with zero warnings. These are point-in-time permission checks, not a claim that authorization can never change after a response is delivered. Ranking is bounded lexical retrieval, not a large-corpus ANN index. No deployment or push.

VERDICT: PASS
