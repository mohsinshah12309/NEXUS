# ADR-001: Durable Agent Workflows with Temporal over BullMQ

- **Status:** Accepted (Immutable)
- **Date:** 2026-12-04

## Context

NEXUS executes multi-step AI incident investigation and remediation pipelines involving external LLM calls, third-party tool side effects, long-running human-in-the-loop (HITL) approval waits (up to 60 minutes), and crash recovery. A simple Redis job queue loses execution progress if a worker restarts mid-workflow unless ad-hoc state machines are hand-built.

## Decision

Adopt **Temporal TypeScript SDK** as the durable workflow orchestration engine across `@nexus/api` and `@nexus/worker`, modeling incident intake, HITL signals (`approvalDecisionSignal`), retry policies, heartbeats, and deterministic workflow replay as Temporal workflows and activities.

## Consequences

- Worker restarts resume cleanly from event checkpoints without re-executing completed LLM/tool side effects.
- Deterministic workflow replay requires strict isolation of non-deterministic I/O inside activities.
- Operational topology requires a Temporal server cluster backed by relational storage.

## Alternatives Considered

1. **BullMQ (Redis Streams/Queues):** Lightweight setup, but lacks native deterministic replay, built-in signal-based 1-hour approval waits, and full event-history inspection without custom state tables.
2. **In-process async orchestration (`Promise` chains):** Zero extra infrastructure, unacceptable durability loss on process crash or deployment restart.
