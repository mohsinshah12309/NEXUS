# NEXUS — Software Engineering Principles & Practices

## 1. Core Engineering Philosophy

**Production Readiness by Design.**

Every feature, every line of code, every architectural decision must answer four questions:

1. What happens when something fails?
2. How do we prove it works?
3. How do we prevent unauthorized actions?
4. How do we measure whether it actually delivers value?

This distinguishes NEXUS from a portfolio project. It is engineered like a production SaaS platform, not a tutorial demo.

---

## 2. TypeScript Engineering Principles

### 2.1 Strict Type Safety

| Principle                 | Rule                                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **No `any`**              | Ban `any` type. Use `unknown` and type guards. Explicit eslint-disable required with justification.        |
| **Explicit return types** | All exported functions must declare return types.                                                          |
| **Discriminated unions**  | Use discriminated unions for status transitions (ExecutionStatus, ApprovalStatus, AgentStatus).            |
| **No implicit any**       | `noImplicitAny: true`, `strictNullChecks: true`, `exactOptionalPropertyTypes: true`.                       |
| **Branded types**         | Use branded types for IDs: `type ExecutionId = string & { __brand: "ExecutionId" }` to prevent mixing IDs. |
| **Zod at boundaries**     | All API inputs/outputs validated with Zod schemas. `z.infer<typeof Schema>` for TypeScript types.          |

### 2.2 Code Organization

- **Domain-driven packages**: `packages/tool-registry`, `packages/policy-engine`, `packages/observability` — each with clear boundaries.
- **No circular dependencies**: Enforced by ESLint. Package A imports Package B, never vice versa without a shared abstraction.
- **Dependency injection**: NestJS providers for services, repositories, and clients. Easy to mock in tests.
- **Single responsibility**: Each class/function does one thing. `TriageAgent` triages; it does not execute remediation.

---

## 3. Backend Engineering Practices

### 3.1 API Design

- **RESTful conventions**: `GET /agents`, `POST /agents`, `PATCH /agents/:id`, `DELETE /agents/:id`.
- **Consistent error format**: `{ status: "error", message: string, code?: string, details?: unknown }`.
- **HTTP status codes**: 200 OK, 201 Created, 204 No Content, 400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, 409 Conflict, 429 Too Many Requests, 500 Internal Server Error.
- **Idempotency**: `Idempotency-Key` header on all state-changing operations.
- **Request ID**: `X-Request-Id` on every request for distributed tracing.
- **Versioning**: API version in URL path (`/api/v1/agents`).

### 3.2 Database Practices

- **Migrations**: Version-controlled schema changes (Prisma/Drizzle migrations).
- **Transactions**: Multi-step database operations wrapped in transactions.
- **Connection pooling**: `maxPoolSize: 20`, `minPoolSize: 5`, `maxIdleTimeMS: 60000`.
- **Soft deletes**: `deletedAt` timestamp instead of hard delete for audit compliance.
- **Read replicas**: Read queries route to replica, writes to primary (future scaling).
- **No SELECT ***: Explicit column selection for performance and safety.

### 3.3 Error Handling

- **Centralized error handler**: NestJS `GlobalExceptionFilter` catches all errors.
- **Typed errors**: `AppError` subclasses (`NotFoundError`, `ValidationError`, `AuthorizationError`, `BusinessError`).
- **No stack traces to client**: Production errors return generic messages; full stack logged server-side with Request ID.
- **Error categorization**: Operational errors (expected, handled) vs. programmer errors (bugs, crash).

---

## 4. Distributed Systems & Durability

### 4.1 Temporal Workflow Practices

- **Idempotent activities**: Same input always produces same result, no duplicate side effects.
- **Retry policies**: Exponential backoff, bounded attempts (max 5).
- **Heartbeats**: Long-running activities send heartbeats to prevent timeout.
- **Deterministic workflows**: Workflow code must be deterministic (no `Math.random()`, no `Date.now()` inside workflow replay).
- **Versioned workflows**: Workflow code changes require version bump; old executions continue on old code.
- **State persistence**: All workflow state in Temporal/PostgreSQL, never in memory.

### 4.2 Event-Driven Architecture

- **Event sourcing**: Execution history stored as immutable event stream.
- **Event schema**: Versioned event schemas (`ExecutionStarted`, `ToolCalled`, `ApprovalRequested`, `ExecutionCompleted`).
- **Dead letter queue**: Failed events routed to DLQ after max retries.
- **Compensation**: Saga pattern — every mutating operation has a compensating action.

### 4.3 Concurrency & Race Conditions

- **Optimistic locking**: Version field on entities updated concurrently.
- **Database transactions**: Multi-table updates wrapped in transactions.
- **Distributed locks**: Redis-based locks for critical sections (prevent duplicate workflow starts).
- **Idempotency keys**: Client-generated UUIDs prevent duplicate submissions.

---

## 5. Frontend Engineering Practices

### 5.1 React/Next.js Practices

- **Server Components by default**: Data fetching on server, Client Components only for interactivity.
- **Type-safe props**: All component props typed with TypeScript interfaces.
- **Error boundaries**: Catch and display errors gracefully without crashing the app.
- **Loading states**: Suspense boundaries with skeleton screens.
- **Accessibility**: ARIA labels, keyboard navigation, color contrast >= 4.5:1.
- **Mobile-first**: Responsive design, touch-friendly targets (44px minimum).

### 5.2 State Management

- **Server state**: SWR/React Query for server data (caching, revalidation, optimistic updates).
- **Client state**: Zustand or React Context for UI state (modals, sidebars, themes).
- **Form state**: React Hook Form + Zod for form validation.
- **No global state pollution**: Avoid Redux unless absolutely necessary.

---

## 6. Testing Strategy

### 6.1 Testing Pyramid

```
        E2E (Playwright)      — 10%
      /                       \
   Integration (Vitest)        — 20%
  /                           \
Unit (Vitest)                 — 70%
```

### 6.2 Test Requirements Per Phase

| Phase Type         | Unit Tests                    | Integration Tests          | E2E Tests      |
| ------------------ | ----------------------------- | -------------------------- | -------------- |
| API endpoint       | Controller logic + validation | DB + auth + endpoint       | Full user flow |
| Workflow activity  | Activity logic                | Temporal worker + activity | Full workflow  |
| Policy engine      | Policy rules                  | Policy + agent permissions | Approval flow  |
| Frontend component | Component rendering           | Component + API mock       | User journey   |

### 6.3 Test Coverage Targets

- **Statements**: 80%+
- **Branches**: 75%+
- **Functions**: 80%+
- **Lines**: 80%+
- **Critical paths**: 100% (auth, payments, approvals, policy)

### 6.4 Test Naming Conventions

- Unit: `*.spec.ts` or `*.test.ts` alongside source
- E2E: `tests/e2e/*.spec.ts`
- Test description: `should <expected behavior> when <condition>`

---

## 7. CI/CD Practices

### 7.1 Pipeline Stages

```yaml
# .github/workflows/ci.yml
1. Lint (ESLint + Prettier)
2. Type-check (tsc --noEmit)
3. Unit tests (Vitest)
4. Integration tests (Vitest + test database)
5. Security audit (npm audit)
6. Evaluation suite (50+ test cases)
7. Build (Docker image)
```

### 7.2 Deployment Practices

- **Blue-green deployment**: Deploy new version alongside old, switch traffic after health check.
- **Canary deployment**: Route 10% traffic to new version, monitor error rate.
- **Rollback**: One-click redeploy previous Docker image tag.
- **Health checks**: `/health` endpoint must return 200 before traffic switch.
- **Smoke tests**: Run after deployment (create incident, list agents, trigger evaluation).

### 7.3 Branch Strategy

- **main**: Production-ready code only.
- **develop**: Integration branch for features.
- **feature/**: Feature branches from develop.
- **hotfix/**: Emergency production fixes.
- **Release**: Tag releases as `v1.0.0`, `v1.0.1`, etc.

---

## 8. Documentation Standards

### 8.1 Architecture Decision Records (ADRs)

Every significant technical decision gets an ADR:

- `docs/adr/001-temporal.md`
- `docs/adr/002-postgresql.md`
- `docs/adr/003-agent-permissions.md`
- `docs/adr/004-event-model.md`

**ADR Template:**

```
# ADR-001: Use Temporal for Durable Workflow Execution

## Status
Accepted

## Context
We need durable, recoverable workflow execution for AI agents. Server restarts must not lose workflow state.

## Decision
Use Temporal (self-hosted) with PostgreSQL persistence.

## Consequences
Positive: Durable execution, automatic retries, state persistence, replay capability.
Negative: Additional infrastructure dependency, learning curve for team.

## Alternatives Considered
- BullMQ: Simpler but no durable state replay.
- Custom scheduler: Too much reinvention.
```

### 8.2 API Documentation

- OpenAPI 3.0 spec (`openapi.yaml` or `openapi.json`)
- Auto-generated from NestJS Swagger decorators
- All endpoints documented with request/response examples
- Authentication schemes documented
- Rate limits documented per endpoint

### 8.3 README Structure

```
# Project Name
- One-line value proposition
- Tech stack badges
- Live demo link
- Architecture diagram
- Quick start (5 minutes)
- API reference
- Contributing guidelines
- License
```

---

## 9. Code Review Standards

### 9.1 Pull Request Requirements

- [ ] Linked to an issue/phase
- [ ] All tests pass
- [ ] TypeScript strict mode passes
- [ ] ESLint passes
- [ ] Documentation updated (if API changed)
- [ ] ADR written (if architectural decision)
- [ ] At least one reviewer approval
- [ ] No `console.log` in production code
- [ ] No committed secrets

### 9.2 Review Checklist for Reviewers

- Is the type safety maintained?
- Are error cases handled?
- Is there an audit trail?
- Is idempotency considered?
- Are security boundaries respected?
- Is the change observable (logging, tracing)?

---

## 10. Observability Practices

### 10.1 Logging

- **Structured logging**: JSON format, no concatenated strings.
- **Log levels**: `error`, `warn`, `info`, `debug`.
- **No sensitive data**: Never log passwords, tokens, or PII.
- **Request ID**: Every log line includes `requestId` for correlation.
- **Log aggregation**: Centralized (SigNoz, ELK, or file-based in dev).

### 10.2 Metrics

- **Business metrics**: Executions per day, success rate, cost per task, human intervention rate.
- **Technical metrics**: API latency, error rate, database connection pool, worker queue depth.
- **SLA metrics**: P95 response time, uptime, mean time to recovery.

### 10.3 Tracing

- **OpenTelemetry**: Distributed traces across HTTP, Temporal, and LLM calls.
- **Span attributes**: `executionId`, `agentId`, `toolId`, `organizationId`.
- **Trace context propagation**: Across service boundaries.

---

## 11. Security Engineering Practices (Cross-Cutting)

| Practice                    | Implementation                                         |
| --------------------------- | ------------------------------------------------------ |
| Defense in depth            | Multiple layers: auth, policy, tool permissions, audit |
| Least privilege             | Agents and users get minimum required permissions      |
| Fail securely               | Default deny, explicit allow                           |
| Complete mediation          | Every request checked, no bypass                       |
| Economy of mechanism        | Simple, understandable security controls               |
| Open design                 | Security not based on secrecy (obscurity ≠ security)   |
| Psychological acceptability | Security controls don't make system unusable           |

---

## 12. Quality Metrics to Publish

| Metric                    | Definition                                   | Target      |
| ------------------------- | -------------------------------------------- | ----------- |
| Test coverage             | Lines covered / total lines                  | 80%+        |
| Evaluation pass rate      | Test cases passed / total                    | 90%+        |
| Policy enforcement rate   | Unauthorized actions blocked / attempted     | 100%        |
| Workflow recovery rate    | Recovered failures / injected failures       | 95%+        |
| Duplicate prevention rate | Duplicate side effects prevented / attempted | 100%        |
| P95 execution latency     | 95th percentile workflow duration            | < 5 seconds |
| Cost per task             | Measured LLM + infrastructure cost           | < $0.10     |

---

## 13. Definition of Done (Per Phase)

A phase is complete only when:

- [ ] Code implemented and committed
- [ ] Unit tests written and passing
- [ ] Integration tests written and passing
- [ ] TypeScript strict mode passes (`tsc --noEmit`)
- [ ] ESLint passes with zero errors
- [ ] Documentation updated (if applicable)
- [ ] ADR written (if architectural decision)
- [ ] Commit pushed to GitHub
- [ ] `phases.md` status updated

---
