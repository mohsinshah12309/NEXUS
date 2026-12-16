# Phase 140 — require local PostgreSQL and Temporal integration results

Start docker compose -f docker-compose.yml up -d --wait postgres temporal, then node scripts/required-integration.mjs. Five local suites passed, one assertion group each. Missing, empty, skipped or failed suites reject the run. GitHub Actions uses ephemeral runner services. Hosted CI has not run.

Local verification only. Supabase and hosted deployment remain unverified.
