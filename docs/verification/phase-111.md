# Phase 111 � append-only execution event store

PostgreSQL event streams use tenant/aggregate/sequence keys, unique event identities, immutable mutation triggers, content digests and per-aggregate transaction locks. Appends require the expected version; an exact previously committed batch can be retried without duplication. A changed retry fails. Schema initialization is serialized across replicas. The shared transaction method supports atomic integration in phase 113.

Pure replay validates tenant/aggregate identity, contiguous sequence, creation ordering, legal status transitions and unique completed stages. No current clock, model call or network request participates in rebuilding state. Batches are bounded to 100 events and streams to 10,000 events; oversized streams fail rather than returning a partial state. This is the event storage foundation, not yet a replacement for every legacy execution write.

The application cannot update, delete or truncate events through ordinary SQL while the trigger remains installed. A database owner can change schema/disable triggers: this is not a claim of protection against a privileged database administrator. Read-time digests detect record corruption; they are not keyed signatures.

Validation:

- `npm run build` passed.
- All `NEXUS_LOCAL_POSTGRES_TEST` integration files ran with the flag set: 14 tests passed across 13 files, including the new real PostgreSQL stream test and existing authentication, audit, retrieval, memory, usage, feedback and A2A tests.
- Eight concurrent same-version writers produced exactly one success. Reinstantiated stores replayed the same state; retries did not append duplicates; cross-tenant reads and appends were isolated; rollback left no event; UPDATE/DELETE/TRUNCATE were rejected.
- Scoped ESLint with `--max-warnings 0` passed.
- CI integration job now enables these PostgreSQL tests instead of silently skipping them. GitHub-hosted CI has not run because this commit has not been pushed.

VERDICT: PASS
