# Phase 86: API key issuance and scopes

Added administrator-only key issuance and metadata listing. Secrets use 256 random bits, are returned once with no-store headers, and persist only as SHA-256 hashes. PostgreSQL stores keys across API instances. Authentication rejects expired keys, cross-tenant headers, missing permission metadata and insufficient scopes. Current active administrator membership is rechecked; keys cannot call the key-management endpoints or inherit unrequested permissions.

Observed verification: workspace build passed; 34 authentication tests passed across four files; scoped ESLint passed with zero warnings. Tests cover secret disclosure boundaries, invalid inputs, expiry, owner deactivation, tenant/scope denial and storage failure. PostgreSQL adapter and hosted deployment were not exercised in this phase. No external service or paid key is required. Rotation and revocation follow in Phase 87.

VERDICT: PASS
