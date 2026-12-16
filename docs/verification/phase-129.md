# Phase 129 — verify worker crash and database disconnect recovery

Vitest with NEXUS_LOCAL_POSTGRES_TEST and NEXUS_LOCAL_TEMPORAL_TEST enabled, one worker. Six tests passed across worker-crash, database-disconnect, operation-journal and failover. Cold startup exceeded 20 seconds, so readiness now allows 60 seconds. History records attempt two rather than a separate terminal timeout. Both fixture workflows completed. Terminating only the test connection rolled back its write and a fresh connection succeeded. Provider throttling was simulated. No cluster outage or live model was tested.

Local verification only. Supabase and hosted deployment remain unverified.
