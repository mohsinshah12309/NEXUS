# Phase 101: Structured-output boundary

Triage, investigation, root-cause and remediation agents now await an instrumented shared parser. It accepts exact JSON, permits only a single enclosing Markdown fence repair, bounds output to 64 KiB and nesting to 32, rejects prototype-related keys, and validates the agent schema. It no longer searches prose for an arbitrary JSON object. Validation spans record repair and rejection events without recording model text or parser excerpts. Generic errors avoid echoing sensitive output.

The shared parser is now asynchronous; all four runtime callers were updated. There is no model repair loop: repair is limited to one deterministic envelope removal, which adds no API cost. OpenAI-compatible completion requests now forward JSON response format. Schema success does not grant authorization; the existing permission gate remains required before tools run.

Verification: workspace build passed. All 31 tests across ten AI/runtime test files passed after correcting a test fixture that confused an unauthorized tool name with a schema-invalid value. The investigation test verifies invalid output fails before registry lookup and produces a rejection trace. Scoped ESLint passed with zero warnings. No deployment or push.

VERDICT: PASS
