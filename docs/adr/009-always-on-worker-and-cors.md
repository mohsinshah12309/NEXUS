# ADR-009: Always-On Worker Heartbeat Monitoring, CORS, and Free-Tier Topology

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-18

## Context

Free-tier PaaS web services (e.g., Render Free) spin down after inactivity and do not host background Temporal workers. Without explicit worker health telemetry and proxy-aware CORS/rate-limiting, the UI cannot distinguish an offline worker from a healthy stack, and Vercel-proxied requests can hit false `429` throttling.

## Decision

1. **Worker Heartbeat Telemetry:** `apps/worker/src/worker-heartbeat.ts` upserts periodic heartbeats (`15s` interval, `60s` TTL) to `worker_heartbeats` in PostgreSQL; `HealthService.checkWorker()` surfaces `checks.worker` and `dependencies.worker` on `GET /health`.
2. **Proxy-Aware CORS & Keep-Alive:** `configureApiApp` enables Express `trust proxy`, enforces explicit `CORS_ORIGINS` allowlists (`credentials: true`), exempts `GET /api/v1/auth/oidc/status` from IP throttling, exposes `GET /health/keepalive`, and ships `.github/workflows/keep-alive.yml` (`*/10 * * * *`) to reduce idle web spin-down.
3. **Always-On Worker Hosting:** `render.yaml` deploys `nexus-api` on Render Free while `apps/worker` + Temporal run on an always-on Linux/Docker host (e.g., Oracle Cloud Always Free ARM VM).

## Consequences

- Operators and dashboards immediately detect when the Temporal worker stops polling (`status: 'degraded'`, `checks.worker: false`).
- Keep-alive cron pings reduce cold starts on free web tiers but do not replace always-on hosting for guaranteed zero-downtime SLAs.

## Alternatives Considered

1. **Probing Temporal TCP port (`7233`) only in `/health`:** Confirms Temporal Server is up, but cannot tell whether a NEXUS worker is actively polling `nexus-incident-queue`.
2. **Running Temporal worker inside the Render Free web process:** Unsuitable for free web tiers that spin down on HTTP inactivity.
