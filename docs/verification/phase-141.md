# Phase 141 — document release rollback and exercise disposable restores

Local restore-drill.integration passed with NEXUS_LOCAL_BACKUP_TEST=1. Database restore times were 1253 ms for one application fixture table, 1850 ms for 36 Temporal tables and 1790 ms for three visibility tables. No full service boot, hosted rollback or key rotation was exercised.

Local verification only. Supabase and hosted deployment remain unverified.
