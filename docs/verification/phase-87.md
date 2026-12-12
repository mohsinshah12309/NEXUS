# Phase 87: API key rotation and revocation

Added administrator-authenticated rotation/revocation endpoints. Rotation preserves scopes and the original absolute expiry, allows 0–3600 seconds of overlap, and admits one replacement per key. PostgreSQL performs the old-key update and replacement insertion in one statement. Revocation is checked on every request without a validity cache. Lifecycle events record the actor and timestamp in the persisted key record. Revocation is idempotent and tenant-bound; keys cannot manage other keys.

Verification: workspace build passed; 36 authentication tests passed; scoped lint passed with zero warnings. A local PostgreSQL test passed with 12 concurrent rotation attempts across two store instances producing exactly one replacement, bounded old-key expiry, cross-tenant denial, persisted lifecycle events and cross-instance revocation. No cloud service, paid API or deployment was used.

Audit records here are database-resident lifecycle evidence, not tamper-proof compliance storage. Rotation retains original expiry; issue a new key when a longer lifetime is needed.

VERDICT: PASS
