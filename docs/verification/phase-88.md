# Phase 88: runtime secret providers

MCP and diagnostic adapters resolve tenant-scoped secretRef mappings immediately before invocation. NEXUS_SECRET_BINDINGS_JSON contains organizationId, reference, provider (env or file), and locator. Environment locators are variable names; file locators are absolute operator-owned mounted paths. Exactly one secretRef or legacy tokenEnv is required per tool mapping. Missing or ambiguous mappings fail closed without legacy fallback. Errors contain only stable codes; no secret-returning HTTP API was added.

Free local providers require no external vault subscription. Mounted files must be protected by host permissions; this phase does not claim encryption of those files. Files are read with a 64 KiB bound on every invocation. Agent/model input cannot choose paths.

Verification: workspace build passed; 17 existing MCP/diagnostic tests and 3 new provider tests passed; scoped lint passed with zero warnings. Coverage includes tenant isolation, ambiguity, missing provider, file replacement, oversized files and sanitized errors.

VERDICT: PASS
