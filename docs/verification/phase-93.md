# Phase 93: API-to-worker identity boundary

The API signs immutable execution context using Ed25519 before starting Temporal work. Production runtime activities verify the signature, issuer/audience, trusted key ID, execution/tenant context and expiry before checkpoint replay, LLM use or tool access. Incident text, selected agent and affected services are bound; standalone LLM prompt/system prompt/model options are also bound. Invalid proofs produce a non-retryable policy denial. Existing tenant-bound MCP credentials and current agent grants/approvals remain independently checked at tool invocation.

API configuration: SERVICE_SIGNING_KEY_ID and SERVICE_SIGNING_PRIVATE_KEY_PEM. Worker configuration: SERVICE_TRUSTED_PUBLIC_KEYS_JSON mapping IDs to PEM public keys. Workers do not need the API private key. Production fails closed without these settings. Local unsigned tests are permitted only when no trust configuration/proof is supplied and NODE_ENV is not production. Keys can be generated locally without a paid identity provider.

Proofs last seven days to permit durable retries. Removing a public key blocks later activities, including cached replay. Older unsigned production executions require an authorized restart with a signed input; expired proofs do not silently renew. Temporal TLS/mTLS and server access controls remain necessary; this signature does not replace transport authentication or authorize arbitrary actions.

Verification: build passed; 121 worker/shared/API regression tests passed, plus a real runtime boundary test. After binding standalone LLM input, nine focused tests passed. Scoped lint passed after declaring the existing Zod dependency. Tests cover tampered tenant/execution/resource/agent/text, expiry, unknown keys, unsigned production denial and cached replay denial. No production deployment, paid service or push.

VERDICT: PASS
