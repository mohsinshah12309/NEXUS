# Phase 141 — document release rollback, ADRs 006–009, and disaster recovery runbooks

Added ADRs `006-zero-trust-oidc-and-vault.md`, `007-sandbox-and-network-egress.md`, `008-cqrs-outbox-and-resilience.md`, and `009-always-on-worker-and-cors.md`, plus `docs/operations/disaster-recovery.md` alongside `docs/runbooks/release-141.md`.

Local `restore-drill.integration` passed earlier with `NEXUS_LOCAL_BACKUP_TEST=1` (1253 ms for application fixture table, 1850 ms for 36 Temporal tables, 1790 ms for 3 visibility tables).

Local verification only. Live hosted cutover, rollback, and credential rotation drills remain pending deployment.
