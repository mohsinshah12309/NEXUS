# Phase 106: Immutable prompt and context versions

Every runtime factory provider now attaches SHA-256 versions for its prepared system prompt, current context, requested configuration/defaults and prompt catalog. The worker reserves these versions in its durable usage row before inference, retains them on completion and emits them as trace attributes. PostgreSQL and in-memory ledgers reject a completion that changes the reserved version manifest. Context bodies are not added to the usage ledger.

LLM_PROMPT_CATALOG_JSON accepts {"versions":[{"version":"SHA256_OF_TEXT","text":"instructions"}],"active":{"BASELINE_SYSTEM_PROMPT_SHA256":"SELECTED_VERSION_SHA256"}}. Duplicate, changed or missing versions fail startup. Switching an active mapping to an earlier immutable entry rolls back system instructions while preserving current incident evidence. Catalog changes take effect when runtime providers are recreated/restarted. Versioning wraps the metered provider so the reservation captures the selected prompt. Generic direct class consumers may supply a context preparer; the production factory supplies the same redaction/budgeting path used by agents.

Verification: workspace build and 30 tests across gateway, versioning, accounting and real PostgreSQL passed. Tests cover rollback, tampered catalog text, unknown active versions, durable manifest capture and rejected version changes. Scoped lint passed with zero warnings after removing a dependency cycle through injected context preparation. Hashes identify inputs; they are not a signed attestation against a database administrator, and they do not archive context text for replay. No deployment or push.

VERDICT: PASS
