# Phase 110 � domain event contracts

Added strict version-1 execution lifecycle envelopes with UUID tenant, aggregate, event, correlation and causation identifiers, positive safe sequence numbers, producer and timestamp. Payloads cover creation, status change and completed worker stages. Stage names match the existing worker. Strict payloads exclude prompt/output bodies and unexpected fields. Completed results are represented by a SHA-256 digest.

Ingress parsing requires a trusted tenant identity and rejects mismatches. Canonical digest generation parses into stable schema field order, so JSON key reordering does not change the digest. Future schema versions fail closed until an explicit reader/upcaster is implemented.

This phase establishes the event contract library. Storage, projections and transactional delivery are separate phases 111�113; it does not claim all existing state writes already emit events.

Validation: `npm run build` passed; `npm exec vitest -- run packages/shared/src/domain-events.test.ts packages/shared/src/types/types.test.ts --maxWorkers=2` passed 16 tests in 2 files. Scoped ESLint `--max-warnings 0` passed. Tests cover round-trip identity, stable hashing, tenant mismatch, invalid versions/sequences/IDs and unexpected payload fields. Existing execution transition regressions passed. No external service or paid API was used.

VERDICT: PASS
