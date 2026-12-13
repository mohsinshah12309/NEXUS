# Phase 99: Policy model routing

Optional LLM_ROUTING_POLICY_JSON is parsed at worker startup by the real provider factory. Each route specifies provider, model, capabilities (text/json/stream), residency (local/global), contextTokens, maxOutputTokens, latencyMs, inputUsdPerMillion and outputUsdPerMillion. Both prices must be zero. Policy residency defaults to local, and maxLatencyMs defaults to 60000. Routes may only reference configured providers; duplicates and cloud routes falsely claiming local residency are rejected.

Selection filters capability, estimated prompt plus output capacity, output limits, residency and declared latency. Eligible routes are ordered by declared latency, then stable provider/model order. The selected route supplies the model rather than trusting a caller override. No match fails closed. Policy mode does not bypass its constraints through the default fallback chain. Existing runtime metering decorates each selected provider.

Example local policy:

```json
{
  "residency": "local",
  "maxLatencyMs": 10000,
  "routes": [
    {
      "provider": "ollama",
      "model": "qwen2.5-coder:7b",
      "capabilities": ["text", "json"],
      "residency": "local",
      "contextTokens": 8192,
      "maxOutputTokens": 1000,
      "latencyMs": 3000,
      "inputUsdPerMillion": 0,
      "outputUsdPerMillion": 0
    }
  ]
}
```

Latency and capabilities are operator declarations, not measured predictions. Token capacity uses the existing character estimate rather than a model-specific tokenizer. Global OpenRouter routing cannot promise a particular geographic region; local-only policy excludes it. Streaming requires the underlying provider to expose streaming; the metered incident provider deliberately does not expose it.

Verification: workspace build passed; 20 AI gateway/routing and worker accounting tests passed. Scoped lint passed with zero warnings. No live external inference, deployment or push.

VERDICT: PASS
