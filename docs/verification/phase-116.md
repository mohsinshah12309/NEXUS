# Phase 116: dependency circuit breakers

Provider and tenant/tool circuits stop repeated calls after classified failures. Cooldown permits one half-open probe; generation tracking prevents stale completions from closing a newer circuit. Abandoned streaming probes reopen. Provider-open errors preserve existing fallback. Authorization runs before tool circuit admission, so revocation remains effective during outages. Transitions emit dependency spans without prompts or tool payloads.

Limits: circuits are per runtime instance, not fleet-global. Transport deadlines remain responsible for stopping calls; a circuit does not kill an uncooperative active operation. Tool registries are bounded to 1,000 tenant/tool entries. No paid service is required.

Validation: scoped ESLint with zero warnings, TypeScript build, and 49 tests in 13 affected files. Tests cover stale completion, single-probe recovery, streaming abandonment, configured provider admission, fallback, tenant isolation, authorization revocation and tracing.

VERDICT: PASS
