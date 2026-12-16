# Phase 138 — filter tenant webhook subscriptions and redrive failed alerts

Vitest alerts.integration and worker alerts passed three tests with local PostgreSQL. ALERT_WEBHOOKS_JSON accepts one target per organization, optional enabled, kinds and keyId. Provision the new HMAC key at the receiver, change secret and keyId together, restart workers, then retire the old key after in-flight deliveries drain. Verify signatures over raw bytes and deduplicate by alert ID. PostgresAlertStore.redrive requires matching org and failed status. Operator configuration only. No live receiver verification.

Local verification only. Supabase and hosted deployment remain unverified.
