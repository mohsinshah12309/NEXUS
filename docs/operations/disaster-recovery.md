# NEXUS Disaster Recovery & Incident Response Runbook

## 1. Recovery Objectives & Backup Inventory

- **PostgreSQL (`DATABASE_URL` / Supabase):** Authoritative store for organizations, users, RBAC, executions, execution steps, approvals, outbox events, budgets, SLOs, and `worker_heartbeats`.
- **Temporal (`TEMPORAL_DATABASE_URL` / `nexus_temporal` & `nexus_temporal_visibility`):** Authoritative durable workflow execution histories.
- **MongoDB Atlas (`MONGODB_URI`):** Document logs, audit mirrors, and ephemeral TTL caches.

## 2. Automated Local Backup & Restore Verification

Run encrypted local backup & isolated restore drills using the repository scripts:

```powershell
# 1. Create encrypted local backup snapshot
Remove-Item Env:\NODE_OPTIONS -ErrorAction SilentlyContinue
npx tsx scripts/backup-local.ts

# 2. Run isolated restore drill against disposable databases
$env:NEXUS_LOCAL_BACKUP_TEST = "1"
npx tsx scripts/restore-drill.ts
```

## 3. PostgreSQL / Supabase Failure Recovery

1. **Pause Admission:** Set maintenance mode / pause incoming incident webhooks at the API gateway.
2. **Drain Workers:** Send `SIGTERM` to `apps/worker` so active heartbeats mark `status = 'stopped'` in `worker_heartbeats` and in-flight activities finish or checkpoint cleanly.
3. **Restore Snapshot:** Restore the latest verified PostgreSQL backup (`pg_restore` / Supabase PITR) into an isolated target first, verify row counts and `executions` / `execution_steps` integrity (`npx tsx scripts/check-supabase.ts <project-ref>`), then swap `DATABASE_URL`.
4. **Verify Health:** Confirm `GET /health` returns `checks.postgres === true`.

## 4. Temporal Namespace & Worker Recovery

1. Restore `nexus_temporal` and `nexus_temporal_visibility` from the synchronized snapshot taken alongside PostgreSQL (see [release-141.md](file:///D:/Projects/NEXUS/docs/runbooks/release-141.md)).
2. Verify Temporal cluster health (`temporal operator cluster health --address <TEMPORAL_ADDRESS>`).
3. Start `apps/worker` (`node apps/worker/dist/main.js`) **before** re-opening API incident intake.
4. Confirm `GET /health` reports `checks.temporal === true` and `checks.worker === true`.
5. **Ambiguous External Effects:** Never auto-replay unconfirmed external side effects; inspect `dead_letter_queue` (`/dlq`) and `execution_steps` first.

## 5. Secret / Credential Compromise Rotation

1. **API Keys & Agent Credentials:** Revoke compromised keys via `/api/v1/security/api-keys/:id` and rotate `JWT_SECRET`.
2. **Encryption Master Key (`ENCRYPTION_MASTER_KEY`):** Provision new key version, re-encrypt mounted vault secrets, restart API/worker, and retire the compromised key version.
3. **Webhook & OIDC Secrets:** Update `APPROVAL_WEBHOOK_URL` / `DLQ_ALERT_WEBHOOK_URL` / OIDC client secrets in hosting environment variables and redeploy.
