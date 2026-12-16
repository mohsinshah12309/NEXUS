# Phase 143 — verify hosted PostgreSQL and remove paid Render worker from blueprint

Deployment pending. The initial TLS connection failed with SELF_SIGNED_CERT_IN_CHAIN. After installing the Supabase CA in ignored local configuration, npx tsx scripts/check-supabase.ts <project-ref> used the NEXUS pool in a read-only transaction. At 2026-12-16T22:23:54Z it returned ok 1, 33 visible public tables and one executions table. No write or hosted API check. Vitest deployment-config and postgres.test.ts passed 19 tests. Free API blueprint only. Configure actual CORS origin, verified database CA, MongoDB and secure Temporal before deploying. Hosted worker, frontend, API, smoke tests and SLO acceptance remain pending.

Local verification only. Supabase and hosted deployment remain unverified.
