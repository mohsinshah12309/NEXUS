# ADR-007: Container/Process Agent Sandboxing and Network Egress Control

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-18

## Context

Agent tools inspect logs, deployments, and runbooks and may trigger remediations or outbound webhooks. Unrestricted subprocess execution or arbitrary URL fetching exposes the host to SSRF (e.g. cloud metadata endpoints `169.254.169.254`), DNS rebinding, and container escapes.

## Decision

1. **Isolated Tool Sandboxing:** High-risk and untrusted tool invocations run via `apps/worker/src/activities/container-sandbox.ts` with non-root user isolation, bounded CPU/memory/timeout limits, and stripped environment variables.
2. **Default-Deny Network Egress & SSRF Guards:** Outbound HTTP requests (tool calls, webhooks, recovery health probes) validate HTTPS schemes, reject redirects, and block private/loopback/metadata IP ranges unless explicitly allowlisted by operator configuration.
3. **PII Redaction:** Sensitive tokens, emails, and credentials are scrubbed before logging, trace export, or LLM context assembly.

## Consequences

- Compromised or prompt-injected tool inputs cannot pivot into internal metadata services or lateral hosts.
- Operators must explicitly configure `RECOVERY_HEALTH_TARGETS_JSON` and webhook allowlists per organization.

## Alternatives Considered

1. **In-process tool execution with regex URL checks only:** Vulnerable to DNS rebinding, HTTP redirects, and host filesystem/env leakage.
2. **Disabling outbound HTTP tools completely:** Prevents real webhook notifications and readiness verification probes.
