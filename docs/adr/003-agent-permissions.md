# ADR-003: Isolated Agent Machine Identity vs Inherited User Permissions

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-04

## Context

Autonomous agents triggered by webhooks or admins often inspect logs, invoke APIs, and propose infrastructure changes. Allowing an agent to inherit the triggering admin's RBAC permissions violates least privilege and expands the blast radius of prompt injection attacks.

## Decision

Every agent receives an isolated **Agent Machine Identity** (`AgentIdentityContext`, `agent_credentials` SHA-256 hashed short-lived tokens with 3600s default TTL) and explicit allowlisted `toolPermissions` (`agent_tool_permissions`). Agents never inherit user/admin roles, and `PolicyEngine` + `ActorAuthGuard` enforce tool permissions deterministically before any tool call runs.

## Consequences

- Compromised prompts cannot escalate to arbitrary organization admin endpoints or unregistered tools.
- High-risk actions require explicit `executions:approve` authorization from a human user.
- Credential issuance, verification, and revocation (`ActorAuthGuard`) add deterministic audit overhead.

## Alternatives Considered

1. **Delegated User JWTs:** Simpler token plumbing, unacceptable privilege escalation surface during autonomous runs.
2. **Static global service API key:** Eliminates per-agent scoping and prevents instant credential revocation per compromised agent.
