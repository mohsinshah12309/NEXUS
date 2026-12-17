# Phase 142 — restrict production CORS, add worker heartbeat health telemetry, and schedule keep-alive checks

- Added `apps/worker/src/worker-heartbeat.ts` (`startWorkerHeartbeatLoop`, 15s interval / 60s TTL) wired into `apps/worker/src/main.ts` so running Temporal workers report liveness to PostgreSQL `worker_heartbeats`.
- Extended `HealthService.checkWorker()` and `getHealth()` in `apps/api/src/health.service.ts` to expose `checks.worker` and `dependencies.worker` on `GET /health`, degrading API health immediately when no active worker heartbeat is present.
- Configured Express `trust proxy` in `apps/api/src/app.ts` and `@SkipThrottle()` on `GET /api/v1/auth/oidc/status` in `apps/api/src/modules/auth/oidc.controller.ts` to prevent shared Vercel-to-Render proxy `429` throttling.
- `.github/workflows/keep-alive.yml` pings `/health/keepalive` every 10 minutes when `NEXUS_KEEPALIVE_URL` is configured.

Local verification only. Live hosted Render/Vercel verification requires pushing and redeploying these changes.
