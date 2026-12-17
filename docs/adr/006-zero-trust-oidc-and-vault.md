# ADR-006: Zero-Trust Identity, OIDC Federation, and Credential Vault

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-18

## Context

NEXUS executes multi-tenant AI incident workflows where human operators sign in from browsers while autonomous agents and MCP clients invoke backend APIs. Relying solely on static shared secrets or coarse role checks creates cross-tenant privilege escalation and credential-leakage risks.

## Decision

1. **Human SSO via OAuth 2.0 / OIDC (PKCE + Nonce + JWKS):** Browser sessions authenticate through `OidcBrowserService` with server-side session binding (`httpOnly` cookies), issuer/audience validation, and `@SkipThrottle()` on lightweight `GET /api/v1/auth/oidc/status` checks.
2. **Scoped API Keys & Short-Lived Agent Credentials:** Service/MCP callers use hashed, scoped API keys (`ActorAuthGuard`), while agents carry tenant-bound identities with `AGENT_FORBIDDEN_SCOPES` enforced by `@nexus/policy-engine`.
3. **Envelope Encryption & Credential Vault:** Secrets are resolved dynamically at execution time and encrypted at rest using versioned master keys (`ENCRYPTION_MASTER_KEY`), never injected into LLM prompts.

## Consequences

- Cross-tenant and privilege-escalation attempts fail closed (`403 Forbidden`) with immutable audit logs.
- Key rotation and revocation take effect without restarting workers or exposing plaintext secrets.

## Alternatives Considered

1. **Shared API key per organization without OIDC or Vault:** Simpler initially, but lacks per-user identity, PKCE SSO federation, and secret-rotation isolation.
2. **Pass secrets via environment variables into tool prompts:** Risks leaking credentials into LLM telemetry and logs.
