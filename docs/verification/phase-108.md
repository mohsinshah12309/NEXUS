# Phase 108: Bounded, sender-bound agent messaging

Parallel teams now receive frozen mailboxes bound by the trusted coordinator to their member identity. Mailboxes reject sender impersonation, foreign recipient reads and unknown recipients. Messages carry protocol version, tenant, execution/correlation ID and timestamp; payloads are cloned, redacted and limited to 64 KiB. Optional sender-scoped idempotency keys return the same message on retry and reject changed payloads. Transcript copies cannot mutate stored messages.

Teams are limited to 16 unique members, four rounds, 200 messages and an overall deadline (30 seconds default, 60 maximum). Completion/deadline revokes publishing capabilities and exposes an abort signal for cooperative cancellation. Arbitrary in-process code is not a sandbox; the root bus is coordinator authority, while workers receive only mailbox capabilities. Uncooperative asynchronous work cannot be forcibly killed, but late messages are denied. Peer consensus remains an informational heuristic, not authorization for side effects.

Real incident activities also create correlated handoff envelopes with artifact hashes and persist them in their idempotent checkpoints. Cached retries reuse the same message identity. Temporal remains the durable workflow transport; the team mailbox itself is an in-process channel, not a distributed message broker. Production activity admission still uses the API/worker service proof.

Verification: build and seven focused messaging, checkpoint and incident-evaluation tests passed; scoped lint passed with zero warnings. Covered spoofed senders, recipient isolation, mutation of returned copies, dedup conflicts, payload limits, stalled workers and checkpoint replay identity. No deployment or push.

VERDICT: PASS
