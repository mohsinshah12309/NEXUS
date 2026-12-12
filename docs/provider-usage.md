# Provider usage accounting

The runtime worker reserves a ledger row before each configured provider attempt and persists usage after a response. PostgreSQL-backed histories use worker_llm_usage; local in-memory histories use an explicitly non-durable ledger. The reservation UUID identifies an actual provider attempt, not a workflow step. Rewriting the same completed record is idempotent; changing its tenant, execution, usage or price is rejected. A retried provider request is a new potentially billable attempt, while replaying a completed activity checkpoint makes no new request.

Configure LLM_PRICES_JSON with operator-reviewed versioned rates:

```json
[
  {
    "provider": "ollama",
    "model": "qwen2.5-coder:7b",
    "version": "local-showcase-v1",
    "inputUsdPerMillion": 0,
    "outputUsdPerMillion": 0
  }
]
```

No paid-provider prices are guessed. Each completed record retains its matching rate/version snapshot. A missing model price is null and increments unpricedCalls. Zero is accepted only when explicitly configured. Rates calculate a token-based estimate, not a provider invoice; separate infrastructure, caching discounts and vendor-specific charges are not included.

Provider-reported counts remain distinct from estimated or unknown usage. Investigation summaries preserve input/output counts; serialized tool-output estimates are not billable LLM tokens. Planning includes both RCA and planner completions. Actual execution tools do not create LLM usage.

GET /api/v1/costs/executions/:executionId/provider-usage requires executions:read and uses the authenticated organization. It returns available, inputTokens, outputTokens, knownCostUsd, pendingCalls, unpricedCalls, estimatedCalls and complete. Missing ledger storage returns available=false. A partial known subtotal does not imply zero total cost: complete=false whenever usage is pending, unpriced or estimated. This endpoint is separate from the legacy manually recorded cost-history API.

Provider errors, process death after sending, or failure to persist a response leave a pending reservation. Reconcile those rows against provider records; do not silently delete them or assume they were free. Outages before reservation persistence prevent sending the request. Underlying configured fallback providers are metered separately. Custom injected composite providers expose only the attempts they report.

Initialize ledger schema before rolling out concurrent workers. Schema initialization is idempotent within a process; PostgreSQL deployment/migration ownership and backups remain part of later infrastructure phases. No prompts, response content or credentials are stored in the usage ledger.
