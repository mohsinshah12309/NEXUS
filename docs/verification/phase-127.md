# Phase 127: saturation, short soak and admission-race fix

A real PostgreSQL stress test ramps concurrency through 1, 2, 8 and 32 against two connections and four pending slots, then sustains overload for 30 seconds. The first run found a real admission race: pg schedules idle-client dispatch asynchronously, so idleCount remained positive while callers accumulated 32 queued requests. The pool now checks existing waiters even when idle connections are still reported. Regression coverage includes an idle-pool burst and zero-wait-capacity idle reuse.

Validation: build, scoped zero-warning lint and 17 affected tests passed after the fix, followed by two passing database admission tests including the added zero-capacity edge case. The successful soak ran 1,050 rounds: 4,200 operations admitted and 29,400 rejected by backpressure. Peak waiting count was four and peak connections two. A normal post-soak query completed in 2.55 ms. Concurrency one/two had no rejections; excess concurrency was intentionally rejected. Reported attempt throughput includes rejections and is not successful-query throughput.

RSS baseline/peak/final were 237,096,960 / 238,333,952 / 91,156,480 bytes. These are diagnostic observations affected by runtime garbage collection, not proof of absence of leaks. The workload uses a ten-millisecond database delay and validates configured admission limits, not maximum production database capacity. Reproduce with NEXUS_LOCAL_STRESS_TEST=1 and `npx vitest run tests/integration/stress-soak.integration.test.ts --maxWorkers=1`. Longer multi-hour soaks remain an operational exercise. No remote load or paid service is used.

VERDICT: PASS
