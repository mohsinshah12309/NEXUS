# Phase 100: Classified, bounded provider failover

The completion chain attempts each configured provider once, with at most four providers and one overall deadline (60 seconds by default). Only explicitly retryable LLMGatewayError failures permit failover. Authentication, invalid output, unknown exceptions, policy denial and cancellation stop immediately. Fallback preserves output limits, temperature, prompt format and the combined cancellation signal while letting the next provider choose its own default model.

The caller deadline also bounds providers that ignore cancellation. Such third-party work cannot be forcibly stopped by JavaScript; no subsequent provider starts after expiration. No streaming failover is exposed, avoiding duplicate output after partial delivery. Runtime metering reserves a separate record before each provider call. An uncertain failed attempt remains pending rather than being erased or reported as free. This does not claim exactly-once upstream inference or billing; free-only factory constraints prevent selecting paid providers.

Verification: 23 gateway/routing/accounting tests passed before lint fixes. After replacing non-null assertions and correcting fixture types, workspace build and 11 focused failover/accounting tests passed; scoped lint passed with zero warnings. Covered transient failure recovery, fatal errors, pre-cancellation, an uncooperative provider deadline, attempt caps and separate failed/successful usage records. No deployment or push.

VERDICT: PASS
