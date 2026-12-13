# Phase 102: Versioned local knowledge ingestion

Added settings:write-protected POST /knowledge, GET /knowledge/:id and DELETE /knowledge/:id?version=N endpoints using the authenticated tenant. Ingestion accepts id, expectedVersion, title, source, content and resource ACLs. The first write requires version zero; subsequent writes and deletes require the current version. Conflicts return HTTP 409. PostgreSQL stores one current document with its chunks and vectors in a single atomic row operation, so replacement and deletion cannot leave stale chunks behind.

Documents are redacted, hashed, split into overlapping bounded chunks and embedded with a deterministic 64-dimensional lexical feature hash. Chunk IDs bind tenant, document, version, content hash and offset. Provenance includes source, version, offsets, content hash and embedding version. This is free local lexical retrieval infrastructure, not a semantic embedding model; no remote model/API is called. Historical document bodies are not retained after replacement. Permission-aware retrieval and runtime tool wiring are the following phase.

Verification: workspace build passed. Four tests across local chunking, real PostgreSQL ingestion and user authorization passed. Eight concurrent updates to one version produced exactly one winner; cross-tenant reads/deletes and stale-version deletes were rejected, replacement removed old chunk identifiers, and deletion removed the current record. Scoped lint passed with zero warnings. No deployment or push.

VERDICT: PASS
