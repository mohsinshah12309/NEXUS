# Phase 137 — start incidents from CLI and keep environment tokens out of config

Vitest packages/cli passed three tests with fixture HTTP, interactive decisions, execution inspection, missing file rejection and environment token checks. Use nexus incident start incident.json and NEXUS_ACCESS_TOKEN or NEXUS_API_KEY. Removed config set --api-key. Legacy config credentials remain on disk until manually removed. Existing binary catches rejection and exits 1. No production action performed.

Local verification only. Supabase and hosted deployment remain unverified.
