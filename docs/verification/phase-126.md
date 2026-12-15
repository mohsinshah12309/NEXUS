# Phase 126: reproducible local load measurement

Added bounded load execution with throughput, status counts, error counts and p50/p95/p99 latency. The HTTP CLI accepts only literal loopback targets, refuses redirects, caps requests/concurrency and applies five-second request deadlines. Run `npx tsx scripts/load-local.ts http://127.0.0.1:3001/health 100 4`; optional NEXUS_LOAD_TOKEN supplies an authorization token without writing it into reports. Generic operations must provide their own deadlines.

Validation: build, zero-warning scoped lint and two focused tests passed after final edits. Unit coverage checks concurrency limits and accounting for thrown/HTTP failures. The live integration test starts the actual Nest API on an ephemeral loopback port and a separate worker process on real local Temporal. Final run: 40 HTTP health requests at concurrency four, zero errors, 187.38 requests/s, p95 68.39 ms; 12 incident workflows at concurrency three, zero errors, 4.60 workflows/s, p95 905.41 ms. An earlier run was slower (40.30 requests/s and 2.09 workflows/s), demonstrating local timing variability.

Reproduce with NEXUS_LOCAL_LOAD_TEST=1 and `npx vitest run tests/integration/load.integration.test.ts --maxWorkers=1` after build. The worker uses fixture tools/model stages; these are orchestration measurements, not live-model throughput. HTTP measurements cover /health, not authenticated write throughput or healthy dependency availability. Tests use local services only and do not establish production capacity or a performance SLA.

VERDICT: PASS
