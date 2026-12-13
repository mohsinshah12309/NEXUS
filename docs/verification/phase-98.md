# Phase 98: Free-capable provider gateway

Ollama and OpenRouter adapters expose incremental streaming, provider usage, cancellation, a 60-second deadline and normalized HTTP/transport errors. Stream parsing bounds response bytes, rejects incomplete streams, handles fragmented lines and cancels the reader when the consumer stops. Streaming is an adapter interface; incident activities continue using the metered completion interface, not unmetered streaming.

The runtime factory permits only local Ollama and official-endpoint OpenRouter free models. Paid primary/fallback providers, remote Ollama endpoints and paid OpenRouter model overrides fail before a request. OpenRouter defaults to openrouter/free. Legacy generic provider classes remain usable by library consumers; this policy is enforced at the production runtime factory and OpenRouter adapter, not a host firewall. Optional free cloud use requires the operator's own API key. No key or credit purchase was made.

Official pricing reference: https://openrouter.ai/openrouter/free and https://openrouter.ai/collections/free-models/ . Free model availability and quotas vary. Local execution consumes the operator's hardware and electricity; no guaranteed hosted uptime is claimed.

Verification: workspace build passed; 17 tests across AI core and worker usage accounting passed. Scoped ESLint passed with zero warnings after fixing nullable-state checks and test method return annotations. Network tests use local HTTP fixtures or mocked transport; no live cloud model availability claim. No deployment or push.

VERDICT: PASS
