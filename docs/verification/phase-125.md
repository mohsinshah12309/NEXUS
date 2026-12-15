# Phase 125: durable reliability alerts

The worker evaluates recent tenants in bounded rotating batches and creates alerts for simultaneous short/long SLO burn. PostgreSQL deduplicates each tenant/kind/hour, leases delivery with SKIP LOCKED, retries with bounded exponential delay, and marks failure after five attempts, including a crash on the final attempt. Default delivery is a durable local inbox. Authorized users can inspect their latest 100 alerts at GET /api/v1/executions/reliability/slo/alerts.

Optional ALERT_WEBHOOKS_JSON entries contain organizationId, an operator-owned HTTPS URL and a secret of at least 32 characters. Delivery uses the existing pinned-address egress transport, rejects private destinations and redirects, bounds attempts to five seconds, signs the JSON body with HMAC-SHA256 in X-Nexus-Signature, and sends the stable alert ID as Idempotency-Key. Payloads contain only alert identity, tenant, kind and creation time. Receivers must verify the signature and deduplicate the ID. Unknown delivery outcomes can repeat; exactly-once external notification is not claimed.

Validation: scoped zero-warning lint, build and 22 tests across five files passed after final edits. Tests cover concurrent enqueue deduplication, tenant listing, retry exhaustion, expired final-attempt leases, concurrent delivery claims, real SLO-driven generation into the inbox, private-address rejection and existing outbox/egress regressions. No external notification or paid service was used. Live delivery to a configured external receiver remains unverified; local inbox mode works without an account or API key.

VERDICT: PASS
