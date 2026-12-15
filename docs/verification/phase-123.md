# Phase 123: measured reliability indicators

Authenticated execution-controller responses now record tenant-scoped minute counters after the response finishes. The protected GET /api/v1/executions/reliability/slo endpoint reports a 30-day window: observed HTTP availability target 99.5%, successful responses within one second target 95%, and independent healthy recovery evidence within five minutes of execution start target 90%. Recovery reads persisted verifyRecovery steps joined to the same tenant execution. Fewer than 100 samples yields insufficient_data; empty ratios are null. Responses explicitly state contractualSla=false.

Validation: zero-warning scoped lint, build and eight tests in three files passed. PostgreSQL tests exercise concurrent observations, cross-tenant isolation, slow/error responses, exclusion of 4xx and a healthy persisted recovery result. The interceptor test confirms final response status, trusted tenant identity rather than a forged header, and once-only recording after handler completion. Existing execution tests passed.

Scope: HTTP counters cover admitted execution-controller requests, not authentication denials, aborted requests, site cold starts or complete host/network outages. Persistence failures are logged with throttling and never block responses, so missing observations remain a known limitation. Recovery counts verification attempts, not incidents that never reach verification. Targets are internal engineering goals, not uptime promises or contractual SLAs. No paid monitoring provider is required.

VERDICT: PASS
