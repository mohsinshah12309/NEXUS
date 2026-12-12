# Phase 80: end-to-end tracing

API workflow starts now extract incoming trace headers and store the new API span context in the durable Temporal payload. Activity attempts retain that parent, record their attempt number and emit a retry event. Agent spans use the same active OpenTelemetry implementation as execution spans, and independent Observability instances share asynchronous context without crossing concurrent requests. Authorized tool calls create child spans and propagate W3C headers to HTTP and MCP sources. The standalone worker initializes and shuts down its telemetry exporter.

Verification observed:

- 123 tests passed across 20 observability, agent-runtime, worker and API trace test files.
- A live localhost Temporal failure-injection test passed: the first recovery activity failed, the second succeeded, both retained the original trace/parent, their span IDs differed, and attempt 2 recorded a retry event.
- Actual OpenTelemetry SDK export matched locally recorded trace and span IDs.
- Concurrent tenant context isolation, parent-child relationships, error cleanup, invalid zero IDs and preservation of unsampled headers were tested.
- Workspace build passed. Scoped lint and commit hooks validate the final change.

The local trace store remains process-local; a deployment needs an OTLP backend for durable cross-process trace search. Exporter initialization is not proof that a remote collector received spans. No deployment or push.

VERDICT: PASS
