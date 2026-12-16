# Phase 142 — restrict production CORS and schedule opt-in readiness checks

Eleven local health and production-origin tests passed. Integrated existing app and env configuration. Production CORS_ORIGINS requires canonical HTTPS origins separated by commas. No implicit preview or extension origins. Set NEXUS_READY_URL to the public readiness endpoint to enable six-hour checks after publishing. Cron execution and hosted replicas unverified. CORS does not prevent sleep.

Local verification only. Supabase and hosted deployment remain unverified.
