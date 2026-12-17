# Dashboard incident relay

This is an isolated recovery exercise. The dashboard uses the incident and approval APIs. It never restarts a customer workload. Only the severity and fixed fixture observations are sent to OpenRouter. The model response cannot authorize actions.

## Setup

1. Apply scripts/dashboard-relay.sql as the API database owner. Keep nexus_private outside the Supabase exposed schemas. Use the project's verified PostgreSQL TLS settings.
2. Configure the API signing identity. The dashboard selects this relay only for signed-in user submissions with dashboardRelay set to true and TEMPORAL_ADDRESS set to temporal-disabled.invalid:7233. Other Temporal clients still require a direct connection.
3. Start Docker Desktop and run docker compose up -d postgres temporal. Confirm nexus-default exists. Reuse the PostgreSQL volume. Do not publish the Temporal port externally.
4. Build the shared packages and worker. From the repository root run node scripts/dashboard-worker.cjs PATH_TO_WORKER_ENV. The file contains SERVICE_TRUSTED_PUBLIC_KEYS_JSON. The ignored root .env provides DATABASE_URL, PG_SSL, PG_SSL_CA_PEM and OPENROUTER_API_KEY. No signing private key is required on the worker.
5. On the configured Windows host, Task Scheduler runs NEXUS Dashboard Worker at user sign-in and retries failures at one-minute intervals. Docker must be running. Stop the task before moving the checkout or rotating the trusted key. Start it again after the update.

## Verification

Sign in at /dashboard using an account with incident write and approval permissions. Create a unique incident with a description. Check the Temporal run ID against the recent incident list. At /approvals review the matching incident and choose a decision. A decision must match the job, tenant and plan. Pending approvals expire after 50 minutes. The workflow times out waiting after one hour. Approved jobs update one synthetic health flag and probe the loopback fixture. Rejected or unsuccessful runs escalate the incident. The worker never marks those resolved.

The Temporal health check measures the dashboard worker heartbeat, with a 60-second cutoff. This does not certify direct API gRPC connectivity or all background queues. Free hosting may sleep. The PC must be awake and connected. After a restart check the original workflow ID and avoid re-submission.
