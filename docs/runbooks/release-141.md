# ADR 141 — Free showcase and incident durability

Accepted for local operation. Hosted acceptance remains pending.

PostgreSQL owns admission, outbox, quota and approval records. Temporal owns replay. A worker can disappear after an external action, so reconcile unknown journal outcomes before retrying. Keep both stores and worker history compatible across rollback. A TCP probe alone cannot prove a workflow can complete.

The free profile keeps Temporal and workers on a controlled host with local container isolation. A sleeping web service cannot guarantee background processing. Do not expose local database or Temporal ports publicly. A hosted API needs private authenticated connectivity to its dependencies before accepting incidents. Keep the frontend in demonstration mode until the acceptance checks pass.

# Operator procedure

1. Record the last working revision, image digests, schema versions and active key IDs. From the candidate checkout run npm ci, npm run build and node scripts/required-integration.mjs with Compose PostgreSQL and Temporal running. Stop on any failed or skipped suite.
2. Pause admission, drain workers and capture coordinated backups following [local backups](local-backups.md). Verify the restore in disposable databases. Preserve durable data volumes.
3. Start compatible workers first, then the API and frontend. Check health/live and health/ready under the configured API prefix. Submit one fixture incident, verify authorized approval, final history and one journal effect. Reopen admission only after checking tenant isolation and SLO samples.
4. On regression pause admission again. Restore previous immutable application images only when schema and recorded histories remain compatible. Replay a sample before draining the new workers. Otherwise keep admission closed and restore coordinated backups to isolated targets before switching connections. Never replay an unknown external effect automatically.
5. For alert key rotation provision the receiver first, update worker keyId and secret, restart, verify signed receipt and retire the old key after draining. Keep secrets outside logs. Roll back to the old key only if uncompromised. For database rotation validate a second credential over verified TLS before revoking the original.

Local restore and replay tests cover parts of this procedure. A hosted cutover, rollback and credential rotation still require an operator drill.
