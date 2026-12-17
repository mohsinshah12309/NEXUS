# Single-host dashboard worker

Use a dedicated Linux VM only after checking the home region, capacity, free compute and storage allowance, and cost estimate. No load balancer, managed database or public application port is required. Limit SSH to the operator. No ports are published by compose.relay.yaml.

## Installation

- Build from a clean checkout with Docker Compose v2. Set RELAY_DB_PASSWORD to a random persistent password in a protected environment file separate from the checkout. Pass that file with docker compose --env-file /etc/nexus/compose.env -f compose.relay.yaml.
- Install /etc/nexus/runtime.env with DATABASE_URL, PG_SSL=true, PG_SSL_CA_PEM and OPENROUTER_API_KEY. Install /etc/nexus/trust.env with SERVICE_TRUSTED_PUBLIC_KEYS_JSON only. Make both files readable by the unprivileged container uid 1000 and inaccessible to other users. Never copy the API signing private key, JWT secret or entire development environment.
- Run build worker, then up -d --wait db with the Compose command above. No worker should run until history is available.

## Migration

Pause intake and wait for open decisions when possible. Stop the Windows dashboard task and the local Temporal server before taking final custom-format pg_dump snapshots of nexus_temporal and nexus_temporal_visibility. Leave PostgreSQL running during backup. Keep encrypted snapshots and compare checksums after SSH transfer. Restore both databases into a fresh PostgreSQL volume with pg_restore --create --exit-on-error --no-owner against postgres. Do not overwrite a populated target. Preserve names and server version. Never start two Temporal clusters against the same workload.

Run up -d --wait temporal and compare namespace, run IDs and pending workflow counts with the source. Then run up -d worker. The worker shares the Temporal network namespace. Recreate both services together after network changes. Confirm the advisory lock and fresh heartbeat, check logs for sync errors, and test a new synthetic incident through the public dashboard while the Windows worker is stopped. Confirm signed intake, model costs, reviewer binding, recovery HTTP 200 and resolved API status. Disable Windows autostart only after successful cutover.

## Rollback

Before new activity, stop both cloud services and resume the original local pair. If workflow history advanced, first quiesce the cloud cluster and transfer both databases back into fresh local storage. Never replay stale snapshots over newer approvals. Keep independent backups because free instances may be reclaimed.
