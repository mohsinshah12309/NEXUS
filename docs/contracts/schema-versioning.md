# NEXUS Contract & Schema Versioning Strategy

## 1. Purpose

`@nexus/contracts` defines the canonical runtime Zod schemas and inferred TypeScript DTOs shared across `apps/api`, `apps/worker`, `apps/mcp-server`, `apps/web`, and domain packages. Because workflow definitions, agent configurations, and external webhooks are persisted or consumed by independent clients, contracts must evolve without breaking running executions or API consumers.

---

## 2. API Path Versioning (`/api/v1`)

All HTTP endpoints are prefixed with a major version segment:

- **Current major version:** `/api/v1` (configured globally in `apps/api/src/main.ts`).
- **Breaking changes** (removing fields, tightening validation on existing required fields, renaming enum members, or changing response envelope shapes) require introducing `/api/v2/...` routes rather than mutating `/api/v1` contracts in place.
- **Additive changes** (adding optional response fields, optional request fields with `.default(...)`, or new endpoints) remain backward-compatible within `/api/v1`.

---

## 3. Contract Evolution Rules

| Change Type                                        | Allowed in Same Major Version? | Rule                                             |
| -------------------------------------------------- | ------------------------------ | ------------------------------------------------ |
| Add optional response field                        | Yes                            | Consumers ignore unknown keys unless strict      |
| Add optional request field with default            | Yes                            | Existing clients omitting the field remain valid |
| Tighten field constraint or make optional required | **No**                         | Requires `/api/v2` or new schema revision        |
| Rename/remove field or enum value                  | **No**                         | Requires deprecation window + `/api/v2`          |

### Error Envelope Stability

All validation failures return HTTP `400 Bad Request` with the standardized error envelope defined by `ApiErrorResponseSchema`:

```json
{
  "status": "error",
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "details": [
    {
      "path": "modelConfig.maxTokens",
      "message": "Number must be less than or equal to 128000",
      "code": "too_big"
    }
  ]
}
```

---

## 4. Immutable Snapshot Versioning (Workflows & Agents)

Persisted `workflow_versions` and `agent_versions` records are **immutable**:

1. Every execution binds to a specific `workflowVersionId` and `agentVersionId`.
2. Editing a workflow or agent produces a new incremented version (`versionNumber + 1`) rather than mutating historical records.
3. Replay and audit inspection validate historical payloads against the schema revision active when the version was created.

---

## 5. Tool Input/Output Boundary Contracts

Every registered tool validates inputs before execution (`validateToolInput`) and validates outputs before returning results to an LLM/agent (`validateToolOutput`) using `.safeParse()`:

- Tool input failures return `TOOL_INPUT_VALIDATION_ERROR` without invoking external side effects.
- Tool output failures return `TOOL_OUTPUT_VALIDATION_ERROR` so malformed or tampered external payloads never pass unvalidated into agent context.

---

## 6. Deprecation Policy

1. Mark deprecated fields or endpoints in OpenAPI metadata (`deprecated: true`) and release notes.
2. Emit `Deprecation` and `Sunset` HTTP response headers for deprecated routes.
3. Retain deprecated `/api/v1` contracts for at least 90 days after `/api/v2` reaches general availability.
