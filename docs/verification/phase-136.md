# Phase 136 — support SDK request cancellation and avoid mutation retries

Vitest packages/sdk passed two tests covering cursor pagination, typed errors, retries, pre-abort, backoff cancellation and single POST attempt. Pass signal to client.request. Existing resource wrappers retain their signatures. Fetch timeout includes response body consumption.

Local verification only. Supabase and hosted deployment remain unverified.
