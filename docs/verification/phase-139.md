# Phase 139 — bind versioned plugin manifests to isolated tool runtimes

Vitest worker container-sandbox passed three tests using a Docker fixture. NEXUS_PLUGINS_JSON is a worker startup array. Use apiVersion 1, numeric x.y.z version, organizationId, toolName, permissions containing only tool:<toolName>, state enabled and runtime with digest image and command. Restart workers to apply. For disabled or uninstalled remove runtime and retain the deny entry. Uninstall removes the binding to executable code, not the Docker image. Existing authorization still applies.

Local verification only. Supabase and hosted deployment remain unverified.
