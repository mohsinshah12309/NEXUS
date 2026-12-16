# Phase 130 — record reproducible local PostgreSQL concurrency benchmarks

Run npx tsx scripts/benchmark-local.ts docs/benchmarks/phase-130.json. After ten warmups, nine 100-query samples returned zero errors. Median queries per second were 443.51, 885.68 and 1700.25 at concurrency 1, 4 and 16. Corresponding median p95 values were 3.57, 18.16 and 14.81 ms. These compare concurrency settings on one revision. Run order, memory pressure and caching influence results.

Local verification only. Supabase and hosted deployment remain unverified.
