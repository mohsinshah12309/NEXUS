# Phase 85: OIDC browser sessions

Implemented one-hour server-side sessions stored as hashes, Secure/HttpOnly host-only cookies, immediate logout revocation, explicit issuer/subject provisioning and current membership checks. Cookie-authenticated mutations require the configured frontend origin. Sessions cannot switch organizations. Provider email/roles do not grant access. API logs omit query strings to avoid recording authorization codes. Frontend exposes configured SSO login and logout.

Configuration: OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, OIDC_REDIRECT_URI (frontend HTTPS origin plus /api/v1/auth/oidc/callback), and OIDC_IDENTITY_BINDINGS_JSON (array of issuer, subject, userId, organizationId). Provision existing users and explicit memberships first. No automatic email linking. Provider logout is not implemented; local logout invalidates the NEXUS session.

Verification: workspace build passed; 43 tests across six files passed, including actual local HTTP routes, session expiry/revocation, role and membership changes, origin and tenant denials, and PostgreSQL persistence across store instances. Ten lint warnings were fixed without suppressions; scoped ESLint passed with zero warnings. Tests use local fixtures; no hosted identity provider or cloud deployment was exercised.

VERDICT: PASS
