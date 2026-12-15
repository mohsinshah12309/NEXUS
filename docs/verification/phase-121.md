# Phase 121: encrypted local backup job

Added AES-256-GCM custom-dump archives with authenticated database/time/checksum metadata, randomized nonces, verification before atomic finalization and bounded per-database retention. The local job backs up application and both Temporal databases, supports a six-hour watch loop, reports failures and requires an operator-supplied secret key. No external paid storage or API is used. Configuration and limitations are documented in docs/runbooks/local-backups.md.

Validation: build, zero-warning scoped ESLint and two focused tests passed after final edits. The cryptographic test rejects altered metadata/tags and wrong keys. The integration test creates three real local PostgreSQL dumps, decrypts and checks the PostgreSQL archive signature, and verifies two-file retention. Temporary encrypted test archives are removed. Restore correctness is intentionally verified in phase 122, not inferred from archive integrity.

Limits: 32 MiB per dump; local Docker PostgreSQL only; watch mode needs a running supervised host; independent snapshots require writer quiescence for coordinated recovery; no off-site copy is provisioned.

VERDICT: PASS
