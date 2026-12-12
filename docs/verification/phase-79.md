# Phase 79: real read-only diagnostic tools

The runtime registry now calls configured authenticated log and deployment evidence sources. It verifies tenant/service mapping, bounded JSON contracts and resource identity, then records source ID, observation timestamp and an evidence digest. All missing adapters fail explicitly; production no longer silently substitutes sample diagnostics or simulated remediation success. The old registry remains available only to explicit dry-run/test consumers.

Observed verification: all 92 worker tests across 10 files passed, including two real local HTTP source endpoints, tenant/resource isolation, invalid credentials, malformed and oversized responses, redirects, duplicate configuration, HTTPS enforcement and unconfigured mutation denial. The existing real-agent pipeline test explicitly injects a dry-run registry. Workspace build and scoped lint are checked before commit.

Configuration and endpoint contracts are in docs/diagnostic-sources.md. Tests prove transport and enforcement locally; no third-party account credentials or live production telemetry were used. No deployment or push.

VERDICT: PASS
