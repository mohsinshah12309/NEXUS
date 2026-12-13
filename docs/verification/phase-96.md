# Phase 96: PII and secret redaction

Added bounded, non-mutating redaction for nested objects/arrays, cycles, sensitive field names, emails, international/US phone patterns, SSNs, bearer tokens and NEXUS API keys. PII_REDACTION_LITERALS_JSON supplies up to 100 literal values; malformed configuration suppresses text rather than leaking it. No user-configured regex is executed.

Applied redaction to LLM prompt/system-prompt preparation, API request/exception logs, and OpenTelemetry/local trace attributes, events, links and exception messages. Raw exceptions still propagate to their caller; telemetry receives a sanitized error without the original stack.

Verification: workspace build passed; 17 shared/AI/observability/incident evaluation tests passed; two focused tests confirmed actual stored trace and model-input redaction. Scoped lint passed with zero warnings. Source objects remain unchanged. Pattern detection is not exhaustive PII discovery or a compliance certification; use configured literals for additional sensitive values. No paid service, deployment or push.

VERDICT: PASS
