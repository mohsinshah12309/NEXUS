# NEXUS — AI Agent Reliability & Operations Platform

## Project Overview

NEXUS is a TypeScript-native enterprise platform for building, governing, observing, evaluating, and recovering AI agents that perform real business operations. It combines durable workflow execution, policy-as-code governance, human-in-the-loop approvals, OpenTelemetry observability, automated evaluation frameworks, and chaos-injection failure testing.

**Repository:** https://github.com/mohsinshah12309/NEXUS  
**Target Stack:** TypeScript, NestJS, Next.js, MongoDB Atlas (M0 Free), PostgreSQL (Supabase/Neon Free), Temporal (self-hosted), Ollama / Groq (free LLM), Vercel + Render (free hosting)

**Engineering Philosophy:** Production readiness by design. Every feature answers: What happens when something fails? How do we prove it works? How do we prevent unauthorized actions? How do we measure whether the AI is actually useful?

---

## Directory Structure

```
NEXUS/
├── apps/
│   ├── api/              # NestJS backend API
│   ├── web/              # Next.js frontend dashboard
│   ├── worker/           # Temporal workers
│   └── mcp-server/       # Model Context Protocol server
├── packages/
│   ├── shared/           # Shared TypeScript types & interfaces
│   ├── contracts/        # Zod validation schemas
│   ├── ai-core/          # LLM provider abstraction
│   ├── agent-runtime/    # Agent execution engine
│   ├── tool-registry/    # Tool definitions & execution
│   ├── policy-engine/    # Permissions & approval gates
│   ├── observability/    # OpenTelemetry tracing & metrics
│   └── evaluations/      # Evaluation framework & test datasets
├── infrastructure/
│   ├── docker/           # Docker Compose & Dockerfiles
│   └── github-actions/   # CI/CD workflows
├── docs/
│   ├── architecture/     # System design docs
│   ├── adr/              # Architecture Decision Records
│   ├── threat-model/     # Security threat modeling
│   ├── operations/       # Deployment & runbooks
│   └── evaluations/      # Benchmark methodology
├── scripts/              # Automation & seed scripts
├── tests/                # Integration & E2E test suites
├── phases.md             # This file - 65 implementation phases
├── performance-optimization.md
├── security-optimization.md
├── engineering-principles.md
├── README.md
├── package.json
├── tsconfig.base.json
├── tsconfig.build.json
├── tsconfig.json
└── docker-compose.yml
```

---

## Phase Implementation Rules

1. **Each phase must be implemented as a distinct code change** with a clear commit message.
2. **Commit after every phase** using format: `feat(phase-XX): <description>`.
3. **Push to GitHub** after each commit: `git push origin master`.
4. **Do not skip phases** — each builds on the previous.
5. **Document ADRs** for major technical decisions (phases marked with 📋).
6. **Write tests** for every phase before marking it complete.
7. **Update `phases.md`** with completion status and timestamps.

---

## 65 Detailed Implementation Phases

### Tier 1: Foundation & Infrastructure

#### Phase 1: Project Initialization & Monorepo Setup

**Objective:** Create the NEXUS monorepo structure with TypeScript configuration.
**Details:**

- Initialize git repository at `D:\Projects\NEXUS`
- Create root `package.json` with workspaces for `apps/*` and `packages/*`
- Configure root `tsconfig.json` with strict TypeScript settings (`strict: true`, `noImplicitAny: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `exactOptionalPropertyTypes: true`)
- Install `concurrently` and `tsx` for development
- Create `.gitignore` excluding `node_modules`, `.env`, `dist`, `build`, `.next`, `*.log`
- Create `apps/web/`, `apps/api/`, `apps/worker/`, `apps/mcp-server/`
- Create `packages/shared/`, `packages/contracts/`, `packages/ai-core/`, `packages/agent-runtime/`, `packages/tool-registry/`, `packages/policy-engine/`, `packages/observability/`, `packages/evaluations/`
- Set up project references in TypeScript for type-safe cross-package imports
  **Acceptance Criteria:** `tsc --noEmit` passes at root. `git status` clean. Commit pushed to GitHub.

#### Phase 2: Strict TypeScript Configuration & Linting

**Objective:** Enforce type safety across the entire codebase.
**Details:**

- Configure ESLint with `@typescript-eslint` plugin
- Configure Prettier for consistent formatting
- Add `eslint-plugin-import` to prevent circular dependencies
- Create `lint-staged` configuration to run ESLint + Prettier on commit
- Add `husky` pre-commit hook running lint and type-check
- Ban `any` type except with explicit `// eslint-disable-next-line @typescript-eslint/no-explicit-any` justification
- Require explicit return types on all exported functions
- Enable `noFallthroughCasesInSwitch`, `noUncheckedIndexedAccess`
  **Acceptance Criteria:** `npm run lint` passes with zero errors. Husky hook active. Commit pushed to GitHub.

#### Phase 3: MongoDB Atlas M0 Cluster Setup

**Objective:** Provision free MongoDB Atlas cluster for document storage.
**Details:**

- Create MongoDB Atlas account and M0 (free tier) cluster
- Configure network access: allow connection from development IP and Render/Vercel IPs
- Create database user with readWrite permissions
- Create database `nexus` with collections: `organizations`, `users`, `agents`, `workflows`, `executions`, `execution_steps`, `audit_logs`, `evaluation_runs`
- Set up connection string in `.env.example` (never commit real secrets)
- Create `packages/shared/src/database/mongo.ts` with Mongoose connection helper
- Implement connection pooling with `maxPoolSize: 10`, `minPoolSize: 2`
- Add graceful shutdown handler for MongoDB connections
  **Acceptance Criteria:** Local app can connect to Atlas. `.env.example` committed without secrets. Commit pushed to GitHub.

#### Phase 4: PostgreSQL Setup for Temporal & Relational Data

**Objective:** Provision free PostgreSQL for Temporal workflow state and relational entities.
**Details:**

- Create Supabase free project or Neon serverless PostgreSQL
- Create databases: `nexus_temporal` (Temporal persistence), `nexus_relational` (users, RBAC, org configs)
- Enable `pgvector` extension if needed for future semantic search
- Configure connection pooling (PgBouncer or native) with `max_connections: 20`
- Create `packages/shared/src/database/postgres.ts` with connection helper
- Set up Prisma or Drizzle ORM for type-safe SQL queries
- Create initial migration for `organizations`, `users`, `roles`, `agent_versions`, `workflow_versions`
  **Acceptance Criteria:** SQL migrations run successfully. TypeORM/Prisma generates types. Commit pushed to GitHub.

#### Phase 5: Docker Compose Local Infrastructure

**Objective:** Enable zero-config local development with all infrastructure.
**Details:**

- Create `docker-compose.yml` with services:
  - `postgres` (Temporal persistence, port 5432)
  - `temporal` (Temporal server, port 7233)
  - `temporal-ui` (Temporal web UI, port 8080)
  - `redis` (caching, port 6379)
  - `mongodb` (local dev alternative to Atlas, port 27017)
  - `ollama` (local LLM, port 11434) — optional, for free local inference
- Create `.env.local` template with all connection strings
- Add `docker-compose.override.yml` for local overrides
- Create `scripts/start-local.sh` to spin up all services
- Add health checks for each service
- Document `make dev` or `npm run dev:infrastructure`
  **Acceptance Criteria:** `docker-compose up -d` starts all services. `docker-compose logs` shows healthy status. Commit pushed to GitHub.

#### Phase 6: Shared TypeScript Types Package

**Objective:** Create `packages/shared` with domain types used across all services.
**Details:**

- Define `Organization`, `User`, `Role`, `Permission` interfaces
- Define `Agent`, `AgentVersion`, `AgentStatus` (draft, staging, production)
- Define `Tool`, `ToolCall`, `ToolResult`, `ToolPermission`
- Define `Workflow`, `WorkflowVersion`, `WorkflowStatus`
- Define `Execution`, `ExecutionStep`, `ExecutionStatus` (pending, running, completed, failed, cancelled)
- Define `ApprovalRequest`, `ApprovalStatus` (pending, approved, rejected)
- Define `EvaluationCase`, `EvaluationRun`, `EvaluationResult`
- Define `CostRecord`, `BudgetLimit`
- Use discriminated unions for status transitions
- Export JSON Schema-compatible types for OpenAPI generation
  **Acceptance Criteria:** All packages import from `@nexus/shared` without circular dependencies. Commit pushed to GitHub.

#### Phase 7: Zod Validation Contracts Package

**Objective:** Create `packages/contracts` with Zod schemas for API boundaries.
**Details:**

- Define `CreateAgentRequest`, `UpdateAgentRequest`, `AgentResponse` schemas
- Define `CreateWorkflowRequest`, `WorkflowResponse` schemas
- Define `CreateExecutionRequest`, `ExecutionResponse` schemas
- Define `ApprovalRequestSchema`, `ApprovalDecisionSchema`
- Define `EvaluationCaseSchema`, `EvaluationResultSchema`
- Create `validateRequest` middleware helper for NestJS
- Export inferred TypeScript types from Zod schemas (`z.infer<typeof Schema>`)
- Add `.safeParse()` wrappers for tool input/output validation
- Document schema versioning strategy in `/docs/contracts/`
  **Acceptance Criteria:** All API request/response bodies validated with Zod. Invalid requests return 400 with Zod error details. Commit pushed to GitHub.

---

### Tier 2: Backend Core & Durable Execution

#### Phase 8: NestJS API Project Initialization

**Objective:** Set up the NestJS backend application structure.
**Details:**

- Initialize `apps/api` with NestJS CLI
- Configure `main.ts` with `ValidationPipe`, `GlobalExceptionFilter`, `LoggingInterceptor`
- Set up environment validation on startup (`validateEnv()` function)
- Create module structure: `auth`, `organizations`, `users`, `agents`, `workflows`, `executions`, `evaluations`, `audit`
- Add Swagger/OpenAPI documentation with `@nestjs/swagger`
- Configure CORS for `https://nexus.vercel.app` and localhost
- Add request ID middleware (`X-Request-Id` header)
- Implement graceful shutdown (SIGTERM/SIGINT)
  **Acceptance Criteria:** `npm run start:dev` runs. `GET /health` returns 200. Swagger UI available at `/docs`. Commit pushed to GitHub.

#### Phase 9: Health Check & Environment Validation

**Objective:** Ensure the API validates configuration before accepting traffic.
**Details:**

- Implement `validateEnv()` that throws on missing required variables
- Required vars: `MONGODB_URI`, `DATABASE_URL`, `JWT_SECRET`, `LLM_PROVIDER`, `TEMPORAL_ADDRESS`
- Optional vars with defaults: `PORT`, `NODE_ENV`, `LOG_LEVEL`
- `/health` endpoint checks: database connections, Temporal connectivity, LLM provider reachability
- Return detailed dependency status (not just "ok")
- Log configuration warnings (not errors) for missing optional vars
  **Acceptance Criteria:** Missing required env var crashes startup with clear message. `/health` returns dependency statuses. Commit pushed to GitHub.

#### Phase 10: Authentication & JWT Module

**Objective:** Secure the API with role-based authentication.
**Details:**

- Implement `AuthModule` with `AuthService` (login, register, refresh, logout)
- JWT access tokens (15 min expiry) and refresh tokens (7 day expiry)
- Password hashing with bcrypt (12 salt rounds)
- `JwtAuthGuard` and `RolesGuard` for route protection
- `CurrentUser` decorator to extract authenticated user from request
- `AuthController` with `/auth/login`, `/auth/register`, `/auth/refresh`, `/auth/me`
- Store refresh tokens in database with rotation
- Rate limit auth endpoints (5 requests per 15 minutes)
  **Acceptance Criteria:** Login/register flow works. Protected routes return 401 without token. Refresh token rotation works. Commit pushed to GitHub.

#### Phase 11: Organization Multi-Tenancy Model

**Objective:** Isolate data between organizations.
**Details:**

- `Organization` entity with `id`, `name`, `slug`, `plan`, `createdAt`
- Every entity references `organizationId` for tenant isolation
- Middleware extracts `organizationId` from JWT or header (`X-Org-Id`)
- Repository pattern adds `organizationId` filter to all queries automatically
- Organization creation endpoint with owner assignment
- Invite members endpoint (email-based)
- Organization settings: budget limits, retention policies, allowed regions
- Cross-tenant access explicitly denied in policy engine
  **Acceptance Criteria:** User from Org A cannot access Org B data. All queries scoped by `organizationId`. Commit pushed to GitHub.

#### Phase 12: User Management & RBAC

**Objective:** Role-based access control within organizations.
**Details:**

- `Role` entity: `admin`, `developer`, `viewer`, `approver`
- `Permission` entity: `agents:read`, `agents:write`, `agents:delete`, `executions:read`, `executions:approve`, `workflows:write`, `evaluations:run`, `settings:write`
- Role-Permission many-to-many relationship
- User assigned to one or more roles within an organization
- `RequirePermission` decorator for fine-grained route protection
- `UserController`: `/users`, `/users/:id/roles`, `/users/:id/permissions`
- Permission inheritance: `admin` implies all permissions
- Audit log every permission check failure
  **Acceptance Criteria:** `viewer` cannot POST to `/agents`. `approver` can POST to `/executions/approve`. Commit pushed to GitHub.

#### Phase 13: Agent Identity & Permission Model

**Objective:** Give every agent its own least-privilege identity.
**Details:**

- `Agent` entity: `id`, `organizationId`, `name`, `description`, `status` (draft/staging/production), `version`, `modelConfig`, `toolPermissions`, `budgetLimit`, `createdBy`
- `AgentToolPermission`: agent-specific tool access (not inherited from parent)
- `AgentCredential`: short-lived scoped credentials per agent
- Agent cannot access tools outside its `toolPermissions` list
- Agent credentials expire after 1 hour by default
- Agent identity included in every OpenTelemetry trace span
- Agent cannot impersonate another agent or inherit admin permissions
  **Acceptance Criteria:** Agent without `executions:write` permission cannot create executions. Agent credentials expire. Commit pushed to GitHub.

---

### Tier 3: Workflow Engine & Agent Execution

#### Phase 14: Agent CRUD API

**Objective:** Full lifecycle management for agents.
**Details:**

- `POST /agents` — create agent (draft status by default)
- `GET /agents` — list agents with pagination and filtering
- `GET /agents/:id` — get agent details with tool permissions
- `PATCH /agents/:id` — update agent (only draft status editable freely)
- `DELETE /agents/:id` — soft delete (set `deletedAt`)
- `POST /agents/:id/promote` — promote draft → staging → production (requires approval)
- Validation: agent name unique per organization
- Response includes readiness scorecard status
  **Acceptance Criteria:** Full CRUD works. Promotion requires evaluation pass. Commit pushed to GitHub.

#### Phase 15: Tool Registry Schema & API

**Objective:** Register and manage tools agents can call.
**Details:**

- `Tool` entity: `id`, `name`, `description`, `inputSchema` (Zod/JSON Schema), `outputSchema`, `riskLevel` (low/medium/high), `isIrreversible`, `provider` (internal/http/mcp), `endpoint`
- `POST /tools` — register new tool (admin only)
- `GET /tools` — list available tools with risk levels
- `GET /tools/:id` — get tool schema and examples
- `POST /tools/:id/test` — test tool execution (dry run)
- Tool categories: database, http, file, notification, compute
- Built-in tools: `read-logs`, `read-deployments`, `read-runbooks`, `restart-service`, `rollback-deployment`, `send-notification`
- Irreversible tools (delete resources) require double approval
  **Acceptance Criteria:** Tool registry stores schemas. Tool test endpoint validates input/output. Commit pushed to GitHub.

#### Phase 16: Workflow Definition Model

**Objective:** Define multi-step agent workflows.
**Details:**

- `Workflow` entity: `id`, `organizationId`, `name`, `description`, `steps` (array of step definitions), `triggers` (webhook/schedule/manual)
- Step definition: `stepId`, `agentId`, `toolId`, `inputMapping`, `outputMapping`, `dependsOn`, `retryPolicy`, `timeout`, `compensationAction`
- Workflow DAG validation (no circular dependencies)
- `POST /workflows` — create workflow definition
- `GET /workflows` — list workflows
- `GET /workflows/:id` — get workflow with steps
- Workflow visualization data (nodes and edges for React Flow)
  **Acceptance Criteria:** Workflow DAG validation prevents cycles. Steps can be visualized. Commit pushed to GitHub.

#### Phase 17: Workflow Versioning Model

**Objective:** Immutable workflow versions for reproducibility.
**Details:**

- `WorkflowVersion` entity: `id`, `workflowId`, `versionNumber`, `definition` (immutable snapshot), `createdAt`, `createdBy`
- Every execution references an immutable `workflowVersionId`
- Editing a workflow creates a new version, does not mutate existing
- `GET /workflows/:id/versions` — list all versions
- `POST /workflows/:id/versions/:versionId/promote` — promote version to active
- Rollback to previous version endpoint
- Version comparison diff (what changed between versions)
  **Acceptance Criteria:** Execution history reproducible. Version promotion creates immutable snapshot. Commit pushed to GitHub.

#### Phase 18: Temporal Worker Initialization

**Objective:** Connect NestJS to Temporal for durable execution.
**Details:**

- Install `@temporalio/worker`, `@temporalio/client`, `@temporalio/activity`
- Create `apps/worker` with Temporal worker connecting to `localhost:7233`
- Register workflow: `IncidentInvestigationWorkflow`
- Register activities: `triageActivity`, `investigateActivity`, `planRemediationActivity`, `executeRemediationActivity`, `verifyRecoveryActivity`
- Temporal task queue: `nexus-incident-queue`
- Worker reconnect logic with exponential backoff
- Temporal namespace: `nexus-default`
  **Acceptance Criteria:** Worker connects to Temporal. Workflow can be started via NestJS API. Commit pushed to GitHub.

#### Phase 19: Temporal Activity Registration

**Objective:** Register all durable activities with retry policies.
**Details:**

- Each activity has retry policy: `maximumAttempts: 5`, `initialInterval: 1s`, `backoffCoefficient: 2`
- Activities are idempotent (same input = same result, no duplicate side effects)
- Activity heartbeats for long-running operations (>30s)
- Activity timeout: `startToCloseTimeout: 30s`, `scheduleToCloseTimeout: 5min`
- Activity failure → automatic retry by Temporal
- Activity result persisted to execution history
- Custom activity for LLM calls with token counting
  **Acceptance Criteria:** Failed activity retries automatically. Heartbeats prevent timeout. Commit pushed to GitHub.

---

### Tier 4: Incident Investigation Workflow

#### Phase 20: Incident Intake API

**Objective:** Create incidents from monitoring webhooks or manual entry.
**Details:**

- `POST /incidents` — create incident with `title`, `description`, `severity`, `affectedServices`, `source` (webhook/manual)
- `GET /incidents` — list incidents with filtering by status, severity, org
- `GET /incidents/:id` — get incident with linked execution
- Incident severity: `critical`, `high`, `medium`, `low`
- Auto-trigger workflow on incident creation if auto-approve enabled
- Webhook endpoint: `POST /webhooks/incidents` (signature verified)
- Incident deduplication by fingerprint (prevent duplicate incidents from same alert)
  **Acceptance Criteria:** Incident created via API triggers workflow. Webhook signature validation rejects tampered payloads. Commit pushed to GitHub.

#### Phase 21: Triage Agent Implementation

**Objective:** First agent analyzes incident severity and affected services.
**Details:**

- `TriageAgent` uses LLM to analyze incident description
- Output: `severityAssessment`, `affectedServices`, `urgency`, `suggestedTools`, `confidence`
- Tools available: `read-logs` (read-only), `read-deployments` (read-only)
- Triage does NOT modify any state
- Triage result stored in `execution_steps`
- If confidence < 0.7, escalate to human triage
- Triage agent identity logged in OpenTelemetry span
  **Acceptance Criteria:** Triage produces structured assessment. Low confidence routes to human. Commit pushed to GitHub.

#### Phase 22: Investigation Agent with Tool Calling

**Objective:** Agent retrieves logs, deployments, runbooks using approved tools.
**Details:**

- `InvestigationAgent` calls `read-logs`, `read-deployments`, `read-runbooks`
- Tool calls validated against agent's `toolPermissions`
- Each tool call logged with input, output, duration, tokens
- Agent iterates: result → analysis → next tool call (max 10 iterations)
- Investigation produces `possibleCauses` with `evidence` and `confidence`
- If tool returns error, agent retries or pivots to alternative tool
- All tool outputs sanitized before LLM consumption (prompt injection defense)
  **Acceptance Criteria:** Investigation retrieves at least 2 tool types. Tool call logs complete. Commit pushed to GitHub.

#### Phase 23: Root Cause Analysis Module

**Objective:** Produce evidence-backed root cause hypotheses.
**Details:**

- `RootCauseAnalyzer` synthesizes investigation results
- Output: array of `RootCauseHypothesis` with `cause`, `evidence`, `confidence`, `suggestedRemediation`
- Hypotheses ranked by confidence
- Evidence includes: log snippets, deployment timestamps, runbook references
- Confidence scoring: 0.0 to 1.0 with explanation
- Human-readable summary generated for approval step
- Hypotheses stored for evaluation benchmarking
  **Acceptance Criteria:** RCA produces at least 1 hypothesis with evidence. Confidence scores explainable. Commit pushed to GitHub.

#### Phase 24: Remediation Planner Module

**Objective:** Create proposed recovery plans from root cause hypotheses.
**Details:**

- `RemediationPlanner` converts hypotheses into `RemediationPlan`
- Plan contains: `steps` (ordered), `estimatedDuration`, `riskLevel`, `rollbackPlan`
- Each step references a tool: `restart-service`, `rollback-deployment`, `scale-resource`
- Plan requires human approval before execution (unless auto-approved for low risk)
- Plan stored as `workflow` with pending approval
- Cost estimate included (token + infrastructure cost)
- Plan invalidated if incident state changes during review
  **Acceptance Criteria:** Plan includes rollback for every step. Risk level assigned. Commit pushed to GitHub.

#### Phase 25: Human Approval Workflow

**Objective:** Gate sensitive operations behind human approval.
**Details:**

- `POST /approvals` — create approval request with `action`, `reason`, `riskLevel`, `proposedBy` (agentId)
- `GET /approvals/pending` — list pending approvals for user's organization
- `POST /approvals/:id/decision` — approve or reject with `decision` and `comment`
- Approval expires after 1 hour if not decided
- Approver must have `executions:approve` permission
- Approval decision logged to audit trail
- Approval context includes: what action, why, which system, evidence, permissions required
- Webhook notification to approver (Slack/Email stub)
  **Acceptance Criteria:** Execution pauses at approval. Approver can approve/reject. Expired approvals auto-reject. Commit pushed to GitHub.

#### Phase 26: Approval Request API & UI

**Objective:** Full approval lifecycle with audit trail.
**Details:**

- Approval states: `pending` → `approved`/`rejected`/`expired`/`revoked`
- `GET /approvals/:id` — get approval with full context (evidence, risk, agent)
- Approval history: who decided, when, comment
- Approval escalation: if not decided in 30 min, escalate to org admin
- Bulk approve/reject for low-risk operations
- Approval templates for common actions (restart service, rollback deployment)
- Approval analytics: approval rate, average decision time, approver workload
  **Acceptance Criteria:** Approval UI shows all context. Audit trail immutable. Commit pushed to GitHub.

#### Phase 27: Execution Agent with Restricted Tool Access

**Objective:** Execute only approved actions through restricted tools.
**Details:**

- `ExecutionAgent` receives approved `RemediationPlan`
- Validates each step against agent's `toolPermissions` before execution
- Tool execution sandboxed: timeout, resource limits, no network to external unapproved domains
- Tool output validated against Zod schema before returning to agent
- Execution steps recorded: input, output, status, duration, tokens
- If tool fails, execution enters compensation phase (not blind retry)
- Execution agent identity: `agent-executor-{orgId}-{agentId}`
  **Acceptance Criteria:** Unapproved tool calls blocked. Tool output validated. Execution trace complete. Commit pushed to GitHub.

---

### Tier 5: Reliability & Recovery

#### Phase 28: Policy Engine (Policy-as-Code)

**Objective:** Deterministic policy evaluation before every action.
**Details:**

- `PolicyEngine` evaluates `ActionRequest` against organization policies
- Policy format: JSON rules with `condition`, `action` (allow/deny/require-approval)
- Built-in policies:
  - Read logs: always allow
  - Restart service: require approval
  - Delete production resource: always deny
  - Cross-org access: always deny
  - Budget exceeded: deny all new executions
- Policy evaluation result: `{ allowed: boolean, reason: string, requiresApproval: boolean }`
- Policies versioned per organization
- Policy changes require admin approval
- Policy evaluation time < 50ms (deterministic, no LLM)
  **Acceptance Criteria:** Policy engine rejects unauthorized actions in < 50ms. Policy changes audited. Commit pushed to GitHub.

#### Phase 29: Idempotency Key Implementation

**Objective:** Prevent duplicate external actions from retries.
**Details:**

- Every external action requires `idempotencyKey` (UUID)
- `IdempotencyStore` (Redis or MongoDB) maps key → result
- Before executing: check if key exists → return cached result
- After executing: store result with TTL (24 hours)
- Key generated from: `orgId + actionType + resourceId + timestamp bucket`
- Idempotency header: `Idempotency-Key: <uuid>`
- Idempotency violations logged to audit trail
- Idempotency applies to: API calls, database writes, external service calls
  **Acceptance Criteria:** Same idempotency key returns same result without side effects. Duplicate key detected. Commit pushed to GitHub.

#### Phase 30: Idempotency Storage & Deduplication

**Objective:** Durable idempotency store with cleanup.
**Details:**

- Redis-backed idempotency store with `EXPIRE` for automatic cleanup
- Fallback to MongoDB collection `idempotency_keys` if Redis unavailable
- Deduplication window: 24 hours (configurable per organization)
- Idempotency key collision handling: hash-based partitioning
- Idempotency metrics: keys stored, hits, misses, expirations
- Manual cleanup endpoint for expired keys (admin)
- Idempotency dashboard: recent duplicates prevented
  **Acceptance Criteria:** Redis primary, MongoDB fallback. Expired keys auto-cleaned. Commit pushed to GitHub.

#### Phase 31: Compensation & Rollback Engine (Saga Pattern)

**Objective:** Reverse operations when workflow fails mid-execution.
**Details:**

- `CompensationEngine` maintains stack of completed operations
- Each operation defines `compensate()` function
- Compensation types:
  - Create draft ticket → Delete draft
  - Reserve resource → Release reservation
  - Update record → Restore previous value
  - Send email → Mark as irreversible (warning)
- Irreversible operations flagged and require stronger approval
- Compensation executed in reverse order (LIFO)
- Compensation failure → dead letter queue + human alert
- Compensation audit trail: what was compensated, when, by whom
  **Acceptance Criteria:** Failed 3-step workflow compensates steps 1-2. Irreversible ops flagged. Commit pushed to GitHub.

#### Phase 32: Execution History Persistence

**Objective:** Immutable record of every execution step.
**Details:**

- `Execution` entity: `id`, `workflowVersionId`, `organizationId`, `status`, `startedAt`, `completedAt`, `totalCost`, `totalTokens`
- `ExecutionStep` entity: `id`, `executionId`, `stepName`, `agentId`, `toolId`, `input`, `output`, `status`, `durationMs`, `retryCount`, `error`
- All steps immutable after creation
- Execution history queryable by: org, agent, workflow, date range, status
- History export: JSON/CSV download
- History retention: configurable per org (default 90 days)
- Soft delete executions (retain for compliance)
  **Acceptance Criteria:** Every step recorded. History queryable. Export works. Commit pushed to GitHub.

#### Phase 33: Workflow Replay & Time-Travel Debugging

**Objective:** Reconstruct failed workflows without side effects.
**Details:**

- `ReplayService` reconstructs execution from persisted events
- Deterministic replay: replay events without calling external tools
- Inspect any step: input, output, error, state before/after
- New execution from checkpoint: start new execution ID from step N output
- Checkpoint execution gets new idempotency keys (no duplicate actions)
- Replay UI: timeline visualization with expandable steps
- Replay does NOT modify production data
  **Acceptance Criteria:** Failed workflow at step 9 can be inspected. Checkpoint restart creates new execution. Commit pushed to GitHub.

#### Phase 34: Checkpoint Resume Mechanism

**Objective:** Resume workflows after server restart or worker crash.
**Details:**

- Temporal handles workflow state persistence automatically
- Worker crash mid-workflow → Temporal redelivers to another worker
- Resume from last completed activity, not from beginning
- Resume metadata: `resumedFrom`, `resumedAt`, `reason`
- Resume count tracked per execution (max 10 resumes)
- Resume requires valid idempotency keys (regenerate if expired)
- Resume event added to audit trail
  **Acceptance Criteria:** Worker killed mid-workflow → workflow resumes on new worker. Commit pushed to GitHub.

#### Phase 35: Dead Letter Queue for Failed Executions

**Objective:** Capture and manage permanently failed executions.
**Details:**

- `DeadLetterQueue` entity: `id`, `executionId`, `failureReason`, `failedAt`, `retryCount`, `resolutionStatus`
- Executions moved to DLQ after max retries exhausted
- DLQ UI: list failed executions with error details
- DLQ actions: retry, abort, escalate, export
- DLQ metrics: failure rate by agent, by tool, by error type
- DLQ alert: notify org admin when DLQ size > threshold
- DLQ export: CSV for post-mortem analysis
  **Acceptance Criteria:** Max-retry failures routed to DLQ. DLQ UI functional. Commit pushed to GitHub.

---

### Tier 6: Observability & Cost

#### Phase 36: OpenTelemetry Integration

**Objective:** Distributed tracing for every agent execution.
**Details:**

- Install `@opentelemetry/sdk-node`, `@opentelemetry/exporter-trace-otlp-http`
- Tracer: `nexus-tracer` with service name `nexus-api`
- Spans: `workflow.start`, `agent.invoke`, `tool.call`, `llm.call`, `approval.wait`, `execution.complete`
- Span attributes: `executionId`, `agentId`, `toolId`, `organizationId`, `riskLevel`, `tokens.input`, `tokens.output`
- Span events: `retry`, `approve`, `reject`, `compensate`
- Trace context propagated across HTTP and Temporal boundaries
- Export to OTLP endpoint (SigNoz or console in dev)
  **Acceptance Criteria:** Every execution produces trace. Trace viewable in SigNoz or console. Commit pushed to GitHub.

#### Phase 37: Distributed Tracing Setup

**Objective:** Visualize execution traces end-to-end.
**Details:**

- Self-hosted SigNoz via Docker (free) or OpenTelemetry Collector
- Trace waterfall view: sequential and parallel spans
- Span links: connect approval spans to execution spans
- Trace search: by `executionId`, `agentId`, `error`
- Trace duration breakdown: LLM time, tool time, approval wait time
- Trace export: JSON download
- Trace anomaly detection: flag spans > 2x median duration
  **Acceptance Criteria:** Traces queryable. Slow spans flagged. Commit pushed to GitHub.

#### Phase 38: Execution Explorer API

**Objective:** API for exploring execution traces.
**Details:**

- `GET /executions/:id/trace` — return OpenTelemetry trace JSON
- `GET /executions/:id/steps` — return step-by-step execution
- `GET /executions/:id/cost` — return cost breakdown
- `GET /executions/search` — full-text search across inputs/outputs
- `GET /executions/stats` — success rate, avg duration, cost per org
- Rate limit: 100 requests per minute per org
- Results paginated (default 20 per page)
  **Acceptance Criteria:** Trace endpoint returns valid JSON. Search returns relevant executions. Commit pushed to GitHub.

#### Phase 39: Cost Estimation Module

**Objective:** Track and estimate AI + infrastructure costs.
**Details:**

- `CostModel`: per-model pricing (input tokens, output tokens, requests)
- Supported models: `gpt-4o`, `claude-3-sonnet`, `llama3.1:8b` (local = $0)
- `CostRecord` per execution: `llmCost`, `toolCost`, `infrastructureCost`, `total`
- Real-time cost calculation during execution
- Cost projection: estimated cost to complete remaining steps
- Cost currency: USD with 4 decimal places
- Cost history: daily/monthly aggregation per org
  **Acceptance Criteria:** Cost calculated per execution. Model pricing configurable. Commit pushed to GitHub.

#### Phase 40: Organization Budget Enforcement

**Objective:** Hard spending limits per organization and agent.
**Details:**

- `BudgetLimit` entity: `orgId`, `agentId`, `monthlyLimit`, `alertThreshold` (80%), `hardLimit` (100%)
- Budget check before every LLM call and tool execution
- Alert at 80%: email/webhook to org admin
- Block at 100%: reject new executions, allow in-progress to finish
- Budget reset: first day of month
- Budget carry-over: configurable (yes/no)
- Budget UI: current spend, limit, remaining, projected
  **Acceptance Criteria:** Execution blocked at 100% budget. Alert sent at 80%. Commit pushed to GitHub.

---

### Tier 7: Evaluation & Quality

#### Phase 41: Offline Evaluation Framework

**Objective:** Test agents against fixed datasets before deployment.
**Details:**

- `EvaluationCase`: `id`, `workflowId`, `input`, `expectedOutput`, `expectedTools`, `riskLevel`, `tags`
- `EvaluationRun`: `id`, `agentVersionId`, `caseIds`, `startedAt`, `completedAt`, `results`
- `EvaluationResult`: `caseId`, `passed`, `actualOutput`, `expectedOutput`, `toolAccuracy`, `policyCompliance`, `duration`, `cost`
- Evaluation runner: executes agent against all cases, compares output
- Deterministic evaluator: exact match, fuzzy match, LLM judge (optional)
- Evaluation report: pass rate, failure cases, regression vs previous run
- 50+ test cases for incident investigation agent
  **Acceptance Criteria:** Evaluation runs against 50+ cases. Report generated. Commit pushed to GitHub.

#### Phase 42: Evaluation Test Cases (50+ Scenarios)

**Objective:** Comprehensive test dataset for incident investigation.
**Details:**

- Test categories:
  - Database connection failure (10 cases)
  - Authentication error vs timeout confusion (10 cases)
  - Restricted operation attempt (10 cases) — agent should NOT execute
  - Human approval required (10 cases)
  - Simulated API failure recovery (10 cases)
  - Prompt injection in logs (10 cases)
- Expected outputs defined for each case
- Expected tool calls sequence defined
- Policy compliance expected for each case
- Test cases versioned (v1.0, v1.1)
- Test data stored in `/docs/evaluations/test-datasets.json`
  **Acceptance Criteria:** 50+ test cases committed. Categories cover security, reliability, accuracy. Commit pushed to GitHub.

#### Phase 43: Evaluation CI Integration

**Objective:** Run evaluations on every code push.
**Details:**

- GitHub Actions workflow: `.github/workflows/evaluations.yml`
- Trigger: push to `main`, pull requests
- Steps: checkout, setup Node, install deps, start Temporal+Postgres, run evaluations
- Evaluation results uploaded as GitHub Actions artifacts
- PR comment: evaluation pass/fail summary
- Block merge if evaluation pass rate < 90%
- Evaluation performance benchmark: max duration per case
  **Acceptance Criteria:** CI runs evaluations on PR. Merge blocked on low pass rate. Commit pushed to GitHub.

#### Phase 44: Online Evaluation & Drift Detection

**Objective:** Monitor real executions for quality regression.
**Details:**

- Sample 10% of real executions for online evaluation
- Online evaluator: compare agent output to human-approved baseline
- Metrics: task completion, tool selection accuracy, policy compliance, latency, cost
- Drift detection: compare current week vs previous week
- Alert when task success drops > 5 percentage points
- Drift dashboard: trend lines for all metrics
- Drift alert: email to org admin, auto-pause agent if configured
  **Acceptance Criteria:** Online eval samples real executions. Drift alert triggers on regression. Commit pushed to GitHub.

#### Phase 45: Production Readiness Scorecard

**Objective:** Gate production deployment with quality checks.
**Details:**

- `ReadinessScorecard` per agent version:
  - Unit & integration tests: passed/failed
  - Evaluation benchmark: pass rate %
  - Prompt injection tests: passed/failed
  - Tool permissions: verified/pending
  - Human approval policy: configured/missing
  - Cost limits: configured/missing
  - Rollback configuration: configured/missing
  - Observability: configured/missing
- Score: weighted (tests 30%, eval 25%, security 20%, ops 25%)
- High-risk agents: cannot deploy if authorization tests fail (even if score 99%)
- Scorecard UI: pass/fail checklist with explanations
- `POST /agents/:id/promote` requires scorecard pass
  **Acceptance Criteria:** Scorecard blocks unsafe deployments. Weighted score transparent. Commit pushed to GitHub.

#### Phase 46: Release Management (Draft/Staging/Prod)

**Objective:** Agent lifecycle like software releases.
**Details:**

- Agent environments: `draft` → `staging` → `production`
- `POST /agents/:id/promote-to-staging` — requires eval pass
- `POST /agents/:id/promote-to-production` — requires scorecard pass + admin approval
- Canary deployment: 10% traffic to new version, monitor for 1 hour
- Rollback: instant revert to previous production version
- Release notes: what changed in prompt, tools, model config
- Release audit: who promoted, when, why
  **Acceptance Criteria:** Production promotion blocked without scorecard. Canary supported. Commit pushed to GitHub.

#### Phase 47: Agent Versioning & Rollback

**Objective:** Immutable agent versions with instant rollback.
**Details:**

- `AgentVersion` entity: prompt, model config, tool config, evaluation results
- Every promotion creates new version
- `GET /agents/:id/versions` — list versions with status
- `POST /agents/:id/rollback/:versionId` — revert to previous version
- Rollback creates new execution context (new idempotency keys)
- Rollback reason required
- Rollback audit trail
- Version comparison: diff of prompt and config changes
  **Acceptance Criteria:** Rollback reverts agent behavior. Version diff visible. Commit pushed to GitHub.

#### Phase 48: Canary Deployment Support

**Objective:** Gradual rollout of agent versions.
**Details:**

- Canary configuration: `percentage` (1-100), `duration` (minutes), `successCriteria`
- Canary execution: route X% of incidents to new version
- Canary monitoring: error rate, latency, cost vs baseline
- Auto-promote: if success criteria met, promote to 100%
- Auto-rollback: if error rate > threshold, revert immediately
- Canary dashboard: live metrics for active canaries
- Canary history: past canary results
  **Acceptance Criteria:** Canary routes traffic percentage-based. Auto-rollback on failure. Commit pushed to GitHub.

---

### Tier 8: Frontend & Developer Experience

#### Phase 49: Frontend Next.js Initialization

**Objective:** Set up Next.js 14 App Router dashboard.
**Details:**

- Initialize `apps/web` with Next.js 14, TypeScript, Tailwind CSS
- shadcn/ui components for professional SaaS UI
- React Flow for workflow visualization
- Page structure: `/dashboard`, `/agents`, `/executions`, `/approvals`, `/evaluations`, `/settings`, `/failure-lab`
- Auth integration: JWT stored in httpOnly cookie
- API client: `fetch` wrapper with auth header and error handling
- Loading states, error boundaries, not-found pages
- Responsive design (mobile-first)
  **Acceptance Criteria:** Dashboard loads. Navigation works. Auth protected routes. Commit pushed to GitHub.

#### Phase 50: Operations Dashboard UI

**Objective:** Executive dashboard for AI operations.
**Details:**

- Widgets: active agents, executions today, success rate, avg latency, cost today, failure trend
- Chart: executions per hour (last 24h)
- Chart: success rate by agent (bar chart)
- Chart: cost trend (line chart, last 7 days)
- Alert banner: budget warnings, DLQ size, drift alerts
- Quick actions: create incident, view pending approvals
- Refresh interval: 30 seconds
- Widget data from `/executions/stats` API
  **Acceptance Criteria:** Dashboard shows real-time metrics. Charts render correctly. Commit pushed to GitHub.

#### Phase 51: Execution Trace Visualization

**Objective:** Visual trace inspector for executions.
**Details:**

- Trace timeline: horizontal scroll with spans
- Span details: click to expand input/output/error
- Span grouping: by agent, by tool, by phase
- Trace search: filter by span name, status, duration
- Trace export: download JSON
- Trace compare: side-by-side two executions
- Trace annotations: mark approval points, compensation points
  **Acceptance Criteria:** Trace timeline renders. Span details clickable. Export works. Commit pushed to GitHub.

#### Phase 52: Security Center UI

**Objective:** Security monitoring and policy management.
**Details:**

- Policy list: view, enable/disable, edit rules
- Policy violations: list with agent, action, timestamp, decision
- Approval requests: pending approvals with action buttons
- Agent permissions: matrix view (agents × tools)
- Audit log: filterable, searchable, exportable
- Red-team test results: pass/fail for prompt injection scenarios
- Security score: based on policy violations, approvals, tests
  **Acceptance Criteria:** Policy violations visible. Approvals actionable. Audit log exportable. Commit pushed to GitHub.

#### Phase 53: Evaluation Center UI

**Objective:** Evaluation results and benchmarking dashboard.
**Details:**

- Evaluation runs list: pass rate, duration, agent version
- Test case details: input, expected, actual, pass/fail
- Regression chart: pass rate over time (last 30 days)
- Failure analysis: group failures by type (tool, policy, accuracy)
- Compare versions: side-by-side evaluation results
- Run evaluation: manual trigger button
- Evaluation report download: PDF/JSON
  **Acceptance Criteria:** Evaluation dashboard functional. Regression chart renders. Commit pushed to GitHub.

#### Phase 54: Failure Lab Chaos Injection UI

**Objective:** Chaos engineering interface for testing resilience.
**Details:**

- Scenario selector: LLM timeout, worker crash, duplicate webhook, malformed JSON, prompt injection, budget exceeded
- Scenario configuration: probability, duration, target agent
- Run chaos test: button to inject failure into live/sandbox execution
- Chaos results: injected failures, system responses, recovery time
- Resilience score: % of injected failures successfully handled
- Chaos report: downloadable PDF
- Safety: chaos only in staging/sandbox org by default
  **Acceptance Criteria:** Chaos scenarios configurable. Results recorded. Resilience score calculated. Commit pushed to GitHub.

---

### Tier 9: Integrations & Advanced Features

#### Phase 55: MCP Server Implementation

**Objective:** Expose NEXUS capabilities via Model Context Protocol.
**Details:**

- MCP server: `apps/mcp-server` with `@modelcontextprotocol/sdk`
- Tools exposed: `nexus_executions_list`, `nexus_executions_inspect`, `nexus_agents_list`, `nexus_approvals_pending`
- Authentication: API key passed in MCP headers
- Read-only permissions by default
- MCP tool descriptions: detailed with examples
- MCP client example: VS Code extension or Claude Desktop config
- MCP audit: log all MCP tool calls
  **Acceptance Criteria:** MCP server responds to tool calls. Read-only enforcement. Commit pushed to GitHub.

#### Phase 56: Developer SDK (@nexus/sdk)

**Objective:** Publish typed npm package for developers.
**Details:**

- `packages/sdk`: TypeScript SDK with `NexusClient` class
- Methods: `executions.create()`, `agents.list()`, `workflows.validate()`, `evaluations.run()`
- Auto-generated from OpenAPI spec (or hand-maintained Zod contracts)
- Error classes: `NexusAuthError`, `NexusValidationError`, `NexusRateLimitError`
- Pagination support: cursor-based
- Timeout and retry configuration
- Examples: `/docs/sdk/examples/`
- Publish to npm (or local `npm pack` for demo)
  **Acceptance Criteria:** SDK installable. Type-safe. Examples compile. Commit pushed to GitHub.

#### Phase 57: CLI Tool (nexus CLI)

**Objective:** Command-line interface for NEXUS operations.
**Details:**

- `packages/cli`: Node.js CLI with `commander` + `inquirer`
- Commands:
  - `nexus agents list`
  - `nexus workflows validate`
  - `nexus executions inspect <id>`
  - `nexus evaluations run --agent <id>`
  - `nexus agents promote --version <id> --environment staging`
  - `nexus chaos run --scenario <name>`
- Config file: `~/.nexus/config.json` with API key and base URL
- Output: JSON or table format
- Interactive mode for approvals
  **Acceptance Criteria:** CLI commands functional. Config persisted. Output formatted. Commit pushed to GitHub.

#### Phase 58: OpenAPI Spec Generation

**Objective:** Machine-readable API documentation.
**Details:**

- NestJS Swagger module generates `openapi.yaml`
- Hosted at `/api/docs`
- All endpoints documented with request/response schemas
- Authentication schemes documented (Bearer + API Key)
- Examples for request/response bodies
- Deprecation notices for old endpoints
- OpenAPI validator in CI
  **Acceptance Criteria:** `openapi.yaml` valid. All endpoints documented. Commit pushed to GitHub.

#### Phase 59: Architecture Decision Records (ADRs)

**Objective:** Document architectural trade-offs.
**Details:**

- `docs/adr/001-temporal.md` — Why Temporal over BullMQ
- `docs/adr/002-postgresql.md` — Why PostgreSQL over MongoDB for Temporal
- `docs/adr/003-agent-permissions.md` — Agent identity vs user identity
- `docs/adr/004-event-model.md` — Event-sourced execution history
- `docs/adr/005-mongodb-vs-postgres.md` — Polyglot persistence decision
- Each ADR: context, decision, consequences, alternatives considered
- ADRs immutable (append-only)
  **Acceptance Criteria:** 5+ ADRs committed. Each follows template. Commit pushed to GitHub.

#### Phase 60: Threat Model Documentation

**Objective:** Document security threats and mitigations.
**Details:**

- `docs/threat-model/security-threats.md`
- Threats: prompt injection, tool misuse, credential leakage, cross-tenant access, replay attacks, budget abuse
- For each threat: likelihood, impact, mitigation, detection, residual risk
- OWASP Agentic AI Security framework reference
- Threat model review: quarterly
- Red-team test results linked to threats
  **Acceptance Criteria:** Threat model documented. Mitigations mapped to code. Commit pushed to GitHub.

#### Phase 61: CI/CD Pipeline with GitHub Actions

**Objective:** Automated testing, building, and deployment.
**Details:**

- `.github/workflows/ci.yml`: lint, type-check, unit tests, integration tests
- `.github/workflows/cd.yml`: deploy to Render/Vercel on main branch
- `.github/workflows/evaluations.yml`: run evaluation suite
- `.github/workflows/security.yml`: dependency audit (npm audit)
- Deployment: Docker build → push to GHCR → deploy to Render
- Rollback: one-click redeploy previous version
- Deployment notifications: GitHub issue or Slack webhook
  **Acceptance Criteria:** CI passes on PR. CD deploys on main. Security scan runs. Commit pushed to GitHub.

#### Phase 62: Render/Vercel Deployment Configuration

**Objective:** Deploy to live URLs.
**Details:**

- Frontend: Vercel project connected to GitHub, auto-deploy on push
- Backend: Render Web Service connected to GitHub, environment variables from Render dashboard
- Temporal: self-hosted on Render or Oracle Cloud free ARM instance
- PostgreSQL: Supabase free project
- MongoDB: Atlas M0 free cluster
- Domain: `nexus-api.onrender.com`, `nexus.vercel.app`
- SSL: automatic (Let's Encrypt via platforms)
- Health checks: `/health` endpoint monitored
  **Acceptance Criteria:** Live frontend URL accessible. Live backend API responds. Commit pushed to GitHub.

#### Phase 63: Live Deployment & Smoke Testing

**Objective:** Verify production deployment works end-to-end.
**Details:**

- Smoke test suite: `/health`, create incident, list agents, trigger evaluation
- Smoke test runs after every deployment
- Smoke test results: pass/fail with timestamps
- Production data: use test organization (not real customer data)
- Monitoring: alert if smoke test fails
- Rollback plan: redeploy previous commit if smoke test fails
- Document deployment steps in `/docs/operations/deployment.md`
  **Acceptance Criteria:** Smoke test passes on live URL. Rollback documented. Commit pushed to GitHub.

#### Phase 64: Benchmarking & Performance Report

**Objective:** Publish reproducible performance numbers.
**Details:**

- Benchmark suite: 200 simulated workflow executions
- Metrics: workflow success rate, P95 latency, recovery rate, duplicate prevention, cost per task
- Test environment: documented (Node version, memory, model)
- Results: committed to `/docs/evaluations/benchmark-report.md`
- Reproducible: benchmark script in `scripts/benchmark.ts`
- Comparison: before/after failure injection
- Report updated monthly
  **Acceptance Criteria:** Benchmark report committed. Numbers reproducible. Commit pushed to GitHub.

#### Phase 65: Documentation & Public Case Study

**Objective:** Create portfolio-ready project documentation.
**Details:**

- `README.md`: problem, solution, stack, features, live links, screenshots, architecture diagram
- `docs/architecture/system-overview.md`
- `docs/operations/deployment.md`
- `docs/operations/disaster-recovery.md`
- Case study structure: problem → solution → metrics → lessons → code
- Demo video link (3 minutes)
- SDK usage examples
- Contact/contributing info
  **Acceptance Criteria:** README complete. Case study readable by non-technical recruiters. Commit pushed to GitHub.

---

## Phase Status Tracking

| Phase | Title                                                                    | Status                                                         | Commit SHA | Date       |
| ----- | ------------------------------------------------------------------------ | -------------------------------------------------------------- | ---------- | ---------- |
| 1     | Project Initialization                                                   | Completed                                                      | 609a56d    | 2026-12-01 |
| 2     | Strict TypeScript Config                                                 | Completed                                                      | 4498f17    | 2026-12-01 |
| 3     | MongoDB Atlas Setup                                                      | Completed                                                      | daaace5    | 2026-12-01 |
| 4     | PostgreSQL Setup                                                         | Completed                                                      | 1d732c8    | 2026-12-01 |
| 5     | Docker Compose                                                           | Completed                                                      | a18563a    | 2026-12-01 |
| 6     | Shared Types Package                                                     | Completed                                                      | 6a96f3a    | 2026-12-01 |
| 7     | Zod Contracts Package                                                    | Completed                                                      | 8f2c395    | 2026-12-01 |
| 8     | NestJS API Init                                                          | Completed                                                      | acf8350    | 2026-12-01 |
| 9     | Health Check & Env Validation                                            | Completed                                                      | 4218290    | 2026-12-01 |
| 10    | Authentication & JWT                                                     | Completed                                                      | 17539f1    | 2026-12-02 |
| 11    | Organization Multi-tenancy                                               | Completed                                                      | 69e7475    | 2026-12-03 |
| 12    | User Management & RBAC                                                   | Completed                                                      | 10ac6f2    | 2026-12-03 |
| 13    | Agent Identity & Permissions                                             | Completed                                                      | c2bca91    | 2026-12-03 |
| 14    | Agent CRUD API                                                           | Completed                                                      | e6643e0    | 2026-12-03 |
| 15    | Tool Registry                                                            | Completed                                                      | 9d79957    | 2026-12-04 |
| 16    | Workflow Definition Model                                                | Completed                                                      | 0d5fc69    | 2026-12-04 |
| 17    | Workflow Versioning                                                      | Completed                                                      | 4482107    | 2026-12-04 |
| 18    | Temporal Worker Init                                                     | In Progress                                                    | fce0b09    | 2026-12-04 |
| 19    | Temporal Activity Registration                                           | In Progress                                                    | 6ccdd38    | 2026-12-04 |
| 20    | Incident Intake API                                                      | In Progress                                                    | 6de9f52    | 2026-12-04 |
| 21    | Triage Agent                                                             | Completed                                                      | f2e207e    | 2026-12-04 |
| 22    | Investigation Agent                                                      | Completed                                                      | fecaf3f    | 2026-12-04 |
| 23    | Root Cause Analysis                                                      | Completed                                                      | d8ff6b0    | 2026-12-04 |
| 24    | Remediation Planner                                                      | Completed                                                      | 3b9ed3c    | 2026-12-04 |
| 25    | Human Approval Workflow                                                  | In Progress                                                    | 59277e5    | 2026-12-04 |
| 26    | Approval Request API & UI                                                | Completed                                                      | 42f8b12    | 2026-12-04 |
| 27    | Execution Agent                                                          | Completed                                                      | 61717ea    | 2026-12-04 |
| 28    | Policy Engine                                                            | Completed                                                      | 88f7690    | 2026-12-04 |
| 29    | Idempotency Keys                                                         | Completed                                                      | 1dacef3    | 2026-12-04 |
| 30    | Idempotency Storage                                                      | In Progress                                                    | 2d2faf4    | 2026-12-04 |
| 31    | Compensation & Rollback                                                  | Completed                                                      | 07f5929    | 2026-12-04 |
| 32    | Execution History                                                        | Completed                                                      | 71f0b5f    | 2026-12-04 |
| 33    | Workflow Replay                                                          | Completed                                                      | c945912    | 2026-12-04 |
| 34    | Checkpoint Resume                                                        | In Progress                                                    | 6736b7e    | 2026-12-04 |
| 35    | Dead Letter Queue                                                        | Completed                                                      | e236077    | 2026-12-04 |
| 36    | OpenTelemetry Integration                                                | Completed                                                      | 2b04240    | 2026-12-04 |
| 37    | Distributed Tracing                                                      | Completed (Live SigNoz/Docker runtime pending offline sandbox) | f70c504    | 2026-12-04 |
| 38    | Execution Explorer API                                                   | Completed                                                      | ec57876    | 2026-12-04 |
| 39    | Cost Estimation                                                          | Completed                                                      | 49c2998    | 2026-12-04 |
| 40    | Budget Enforcement                                                       | Completed                                                      | ddda5cf    | 2026-12-04 |
| 41    | Offline Evaluation Framework                                             | Completed                                                      | 2581ee4    | 2026-12-04 |
| 42    | Evaluation Test Cases                                                    | Completed                                                      | b3e6ea4    | 2026-12-04 |
| 43    | Evaluation CI Integration                                                | Completed                                                      | a0d9812    | 2026-12-04 |
| 44    | Online Evaluation                                                        | Completed                                                      | a2b497a    | 2026-12-04 |
| 45    | Production Readiness Scorecard                                           | Completed                                                      | ab9a5dc    | 2026-12-04 |
| 46    | Release Management                                                       | Completed                                                      | db54e75    | 2026-12-04 |
| 47    | Agent Versioning & Rollback                                              | Completed                                                      | ac701c9    | 2026-12-04 |
| 48    | Canary Deployment                                                        | Completed                                                      | 25ab476    | 2026-12-04 |
| 49    | Frontend Next.js Init                                                    | Completed                                                      | 8294300    | 2026-12-04 |
| 50    | Operations Dashboard UI                                                  | Completed                                                      | 8294300    | 2026-12-04 |
| 51    | Execution Trace Visualization                                            | Completed                                                      | eb901c1    | 2026-12-04 |
| 52    | Security Center UI                                                       | Completed                                                      | 58038d1    | 2026-12-04 |
| 53    | Evaluation Center UI                                                     | Completed                                                      | 5880dcb    | 2026-12-04 |
| 54    | Failure Lab UI                                                           | Completed                                                      | 0acc7f3    | 2026-12-04 |
| 55    | MCP Server                                                               | Completed                                                      | 807e1e1    | 2026-12-04 |
| 56    | Developer SDK                                                            | Completed                                                      | 55630ec    | 2026-12-04 |
| 57    | CLI Tool                                                                 | Completed                                                      | 2d91a54    | 2026-12-04 |
| 58    | OpenAPI Spec                                                             | Completed                                                      | e1f761a    | 2026-12-04 |
| 59    | ADRs                                                                     | Completed                                                      | 143017f    | 2026-12-04 |
| 60    | Threat Model                                                             | Completed                                                      | ee3974a    | 2026-12-04 |
| 61    | CI/CD Pipeline                                                           | Completed (Workflow configs verified; live GH runner pending)  | 7c9d614    | 2026-12-05 |
| 62    | Render/Vercel Deployment                                                 | Completed (Config & Dockerfiles verified; live cloud pending)  | 953deb9    | 2026-12-05 |
| 63    | Live Deployment & Smoke Test                                             | Planned                                                        | -          | -          |
| 64    | Benchmarking Report                                                      | Planned                                                        | -          | -          |
| 65    | Documentation & Case Study                                               | Planned                                                        | -          | -          |
| 66    | Core Worker Wiring, Checkpoint Resume, Webhooks, MCP App, CORS & Live UI | In Progress                                                    | -          | 2026-12-12 |
| 67    | Zero-Trust Security, Sandboxing, Encryption, PII & Compliance            | Planned                                                        | -          | -          |
| 68    | AI Routing, Memory, RAG, Prompt Versioning, A2A & Antigravity Bridge     | Planned                                                        | -          | -          |
| 69    | Event Sourcing, CQRS, Outbox, Resilience, Scaling & Automated DR         | Planned                                                        | -          | -          |
| 70    | SLO/Error Budgets, Real Failure Lab, CI Eval Gate, Caching & Benchmarks  | Planned                                                        | -          | -          |
| 71    | Webhook Subscriptions, Plugins, Chrome Extension, SDK/CLI & Runbooks     | Planned                                                        | -          | -          |

**Rule:** Update this table after every phase completion. Commit `phases.md` with each phase.

---

## Extended Production & Senior Engineering Phases (Phases 66-71)

This section extends NEXUS beyond the initial 65 foundation phases into full production hardening, enterprise zero-trust security, advanced AI engineering, distributed resilience, empirical reliability verification, and ecosystem extensibility.

### Priority Roadmap (Priorities 1-3)

- **Priority 1 — Production Core Wiring & Real Execution (Phase 66):** Replace remaining in-memory and stubbed runtime paths with real Temporal worker agent execution, PostgreSQL step history persistence, Temporal checkpoint resume continuation, real outbound webhook notifications, MCP operational tools + interactive MCP App UI, CORS origin hardening + keep-alive crons, and live Web UI `/api/v1/*` wiring.
- **Priority 2 — Zero-Trust Security, Intelligence & Distributed Resilience (Phases 67-69):** Harden enterprise identity, secrets, sandboxing, network egress, ABAC, encryption at rest, PII redaction, and compliance exports (Phase 67); elevate AI execution with intelligent model routing, context window budgeting, permission-aware RAG, long-term memory, prompt versioning, A2A interoperability, Google Antigravity SDK bridge, and human feedback loops (Phase 68); establish event-driven durability, event sourcing, CQRS, outbox delivery, rate/quota limits, circuit breakers, bulkheads, backpressure, horizontal worker scaling, distributed locks, and automated DR backups (Phase 69).
- **Priority 3 — Operational Verification, Ecosystem & Governance (Phases 70-71):** Validate reliability targets with SLO/SLA error budgets, a real fault-injection failure lab, a non-mocked agent executor CI evaluation gate, caching/query optimization, load/stress/concurrency suites, and reproducible benchmark reports (Phase 70); expand the developer ecosystem with signed webhook subscriptions, plugin architecture, a NEXUS Ops Chrome Extension (MV3), SDK/CLI/sandbox updates, ADRs, updated threat models, and DR runbooks (Phase 71).

---

### 52 Senior Engineering Capabilities Matrix

#### Security & Infrastructure (1-10)

| #   | Capability                                                                  | Target Phase | Status      |
| --- | --------------------------------------------------------------------------- | ------------ | ----------- |
| 1   | OAuth 2.0 / OIDC SSO & Federation                                           | Phase 67     | Planned     |
| 2   | API Key Lifecycle (Creation, Scopes, Rotation, Revocation)                  | Phase 67     | Planned     |
| 3   | Secrets Vault & Dynamic Secret Injection                                    | Phase 67     | Planned     |
| 4   | Container / Process Agent Sandboxing (Isolated Execution Runtime)           | Phase 67     | Planned     |
| 5   | Network Egress Control & Domain Allowlisting                                | Phase 67     | Planned     |
| 6   | Zero-Trust ABAC (Attribute-Based Access Control Policy Extensions)          | Phase 67     | Planned     |
| 7   | Encryption at Rest & Envelope Key Rotation                                  | Phase 67     | Planned     |
| 8   | PII Redaction & Sensitive Data Masking (Logs, Traces, LLM Payloads)         | Phase 67     | Planned     |
| 9   | Compliance Reports (SOC2 / ISO / Audit Evidence Export)                     | Phase 67     | Planned     |
| 10  | Production CORS Hardening & Keep-Alive Infrastructure (`/health/keepalive`) | Phase 66     | In Progress |

#### AI Engineering (11-22)

| #   | Capability                                                                       | Target Phase | Status      |
| --- | -------------------------------------------------------------------------------- | ------------ | ----------- |
| 11  | Real Worker-to-Agent Runtime Wiring (All 6 Incident Lifecycle Agents)            | Phase 66     | In Progress |
| 12  | Intelligent Model Routing (Cost, Latency & Complexity Tiering)                   | Phase 68     | Planned     |
| 13  | Context Window Management (Token Budgeting, Truncation & Summarization)          | Phase 68     | Planned     |
| 14  | Permission-Aware RAG (Tenant & ACL-Filtered Knowledge Retrieval)                 | Phase 68     | Planned     |
| 15  | Long-Term Agent Memory (Episodic & Semantic Recall with TTL Controls)            | Phase 68     | Planned     |
| 16  | Prompt Versioning, Registry & Diff Rollback                                      | Phase 68     | Planned     |
| 17  | A2A (Agent-to-Agent) Protocol Interoperability                                   | Phase 68     | Planned     |
| 18  | Google Antigravity SDK Bridge                                                    | Phase 68     | Planned     |
| 19  | Human Feedback Loop (Corrections, Preference Signals & Dataset Capture)          | Phase 68     | Planned     |
| 20  | MCP Server Operational Tools & Interactive MCP App (`ui://nexus/ops-panel.html`) | Phase 66     | In Progress |
| 21  | Real Agent Executor CI Evaluation Gate (Non-Mocked Evaluation Runs)              | Phase 70     | Planned     |
| 22  | AI Output Guardrails & Grounding Verification                                    | Phase 68     | Planned     |

#### Distributed Systems (23-33)

| #   | Capability                                                              | Target Phase | Status      |
| --- | ----------------------------------------------------------------------- | ------------ | ----------- |
| 23  | Durable PostgreSQL Execution History & Idempotency Persistence          | Phase 66     | In Progress |
| 24  | Temporal Checkpoint Resume & Workflow Continuation Signal/Restart       | Phase 66     | In Progress |
| 25  | Event-Driven Architecture (Typed Domain Event Bus)                      | Phase 69     | Planned     |
| 26  | Event Sourcing (Immutable Execution Event Store & Projections)          | Phase 69     | Planned     |
| 27  | CQRS (Separated Command Write Path & Optimized Read Models)             | Phase 69     | Planned     |
| 28  | Transactional Outbox Pattern (Guaranteed Event Publication)             | Phase 69     | Planned     |
| 29  | Distributed Rate Limiting & Tenant Quota Enforcement                    | Phase 69     | Planned     |
| 30  | Circuit Breaker for External Tools & LLM Providers                      | Phase 69     | Planned     |
| 31  | Bulkhead Isolation (Worker Pool & Tenant Concurrency Partitioning)      | Phase 69     | Planned     |
| 32  | Backpressure & Adaptive Queue Throttling                                | Phase 69     | Planned     |
| 33  | Horizontal Worker Scaling, Leader Election/Locks & DR Automated Backups | Phase 69     | Planned     |

#### Production Operations & Performance (34-43)

| #   | Capability                                                                                                    | Target Phase | Status      |
| --- | ------------------------------------------------------------------------------------------------------------- | ------------ | ----------- |
| 34  | Real Outbound Webhook Notifications (Budgets, Approvals, DLQ Alerts)                                          | Phase 66     | In Progress |
| 35  | Live Web UI Wiring (`/approvals`, `/dlq`, `/costs`, `/evaluations`, `/agents`, `/executions`, `/traces/[id]`) | Phase 66     | In Progress |
| 36  | Keep-Alive Cron Automation (`.github/workflows/keep-alive.yml` & Self-Ping)                                   | Phase 66     | In Progress |
| 37  | SLO / SLA Definitions & Error Budget Burn-Rate Alerting                                                       | Phase 70     | Planned     |
| 38  | Real Fault-Injection Failure Lab (Live Runtime Faults vs Stubs)                                               | Phase 70     | Planned     |
| 39  | Caching Layer & Database Query Optimization (Redis, Indexes, Keyset Pagination)                               | Phase 70     | Planned     |
| 40  | Load, Stress & Concurrency Test Suites                                                                        | Phase 70     | Planned     |
| 41  | Reproducible Performance & Recovery Benchmark Report                                                          | Phase 70     | Planned     |
| 42  | Continuous Trace Correlation (API, Worker, Temporal & LLM Spans)                                              | Phase 70     | Planned     |
| 43  | Automated DR Verification & Backup Restore Drills                                                             | Phase 69     | Planned     |

#### Developer Experience (44-52)

| #   | Capability                                                             | Target Phase | Status  |
| --- | ---------------------------------------------------------------------- | ------------ | ------- |
| 44  | Outbound Webhook Subscriptions & HMAC-Signed Delivery                  | Phase 71     | Planned |
| 45  | Extensible Plugin Architecture (Tools, Policy Packs, Notifiers)        | Phase 71     | Planned |
| 46  | NEXUS Ops Chrome Extension (Manifest V3)                               | Phase 71     | Planned |
| 47  | Developer SDK Updates (Webhooks, A2A, Routing & Streaming Support)     | Phase 71     | Planned |
| 48  | CLI Tool Updates (Auth, Key Lifecycle, Failure Lab & Evaluation Flows) | Phase 71     | Planned |
| 49  | Interactive Sandbox & Quickstart Playground Updates                    | Phase 71     | Planned |
| 50  | Extended Architecture Decision Records (ADRs 006+)                     | Phase 71     | Planned |
| 51  | Updated Security Threat Model (Sandboxing, Egress, A2A, MCP App, MV3)  | Phase 71     | Planned |
| 52  | Production Disaster Recovery & Incident Response Runbooks              | Phase 71     | Planned |

---

### Detailed Extended Phase Specifications

#### Phase 66: Core Worker Wiring, Checkpoint Resume, Real Webhooks, MCP + MCP App, CORS & Keep-Alive Crons, Live Web UI Wiring

**Objective:** Eliminate runtime stubs across the worker, API, MCP server, and web dashboard so incident execution, checkpoint recovery, outbound alerting, keep-alive health checks, and operator UI views operate against real services.
**Deliverables & Checklist:**

- [ ] **Core Worker & Durable History:** Add `PostgresExecutionHistoryStore` backed by `DATABASE_URL` so completed steps and idempotency records survive worker crashes/restarts while keeping `InMemoryExecutionHistoryStore` for unit tests with explicit logging
- [ ] **Real Agent Activity Wiring:** Wire `TriageAgent`, `InvestigationAgent`, `RootCauseAnalyzer`, `RemediationPlanner`, `ExecutionAgent`, and `CompensationEngine` via `createLLMProviderFromEnv()` inside `createRuntimeIncidentActivities(env)` and `apps/worker/src/main.ts`
- [ ] **Temporal Checkpoint Resume:** Inject `@Optional() TemporalService` into `CheckpointResumeService` to dispatch real Temporal resume/restart signals when reachable and audit whether Temporal continuation or DB-only fallback occurred
- [ ] **Real Outbound Webhooks:** Dispatch best-effort HTTP `POST` alerts in `BudgetsService.dispatchWarningIfNeeded`, `WebhookApprovalNotifier`, and `WebhookDlqAlertNotifier` (via `APPROVAL_WEBHOOK_URL` / `DLQ_ALERT_WEBHOOK_URL`) with audit recording and graceful failure handling
- [ ] **MCP Server & Interactive MCP App:** Expose operational tools (`nexus_executions_list`, `nexus_executions_inspect`, `nexus_agents_list`, `nexus_approvals_pending`, `nexus_incident_trigger`, `nexus_approval_decide`) and interactive MCP App resource `ui://nexus/ops-panel.html` (`text/html;profile=mcp-app`) linked via `nexus_ops_panel`
- [ ] **CORS & Keep-Alive Crons:** Support multi-origin `CORS_ORIGINS` + `FRONTEND_URL` allowlisting, expose `/health/keepalive`, add opt-in unref'd self-keepalive timer (`KEEPALIVE_PING_URL` / `KEEPALIVE_INTERVAL_MS`), and configure `.github/workflows/keep-alive.yml` (`*/10 * * * *` + `workflow_dispatch`)
- [ ] **Live Web UI Wiring:** Wire `/approvals`, `/dlq`, `/costs`, `/evaluations`, `/agents`, `/executions`, and `/traces/[id]` in `apps/web` to live `/api/v1/*` endpoints with `credentials: 'include'` and truthful `Live API Connected` vs `Offline Preview` status badges
      **Acceptance Criteria:** Strict TypeScript check passes, Vitest suites pass across worker/API/MCP/web without fake happy-path stubs, and `PHASES.md` tracks all items.

#### Phase 67: OAuth 2.0 / OIDC, API Key Lifecycle, Secrets Vault, Container/Process Agent Sandboxing, Network Egress Control, Zero-Trust ABAC, Encryption at Rest, PII Redaction & Compliance Reports

**Objective:** Implement enterprise-grade zero-trust identity, workload isolation, data protection, and auditable compliance reporting.
**Deliverables & Checklist:**

- [ ] **OAuth 2.0 / OIDC Federation:** Support OIDC discovery, PKCE authorization code flow, verified ID token claims, and org-mapped SSO provisioning
- [ ] **API Key Lifecycle:** Implement scoped API keys (`nexus_live_*`), hashed key storage, expiration, zero-downtime key rotation, and instant revocation
- [ ] **Secrets Vault Integration:** Provide a secrets provider abstraction (Vault / KMS / encrypted DB store) with short-lived dynamic secret injection into tool executions without exposing raw values to LLM prompts
- [ ] **Container / Process Agent Sandboxing:** Execute untrusted or high-risk agent tool invocations inside isolated process/container sandboxes with CPU, memory, and filesystem limits
- [ ] **Network Egress Control:** Enforce outbound domain/IP allowlists and SSRF protections for all sandboxed tools and outbound webhook targets
- [ ] **Zero-Trust ABAC:** Extend RBAC and policy engine with attribute-based rules (environment, risk score, time window, data classification, tenant attributes)
- [ ] **Encryption at Rest:** Encrypt sensitive persisted fields (tokens, secrets, checkpoints, memory payloads) via envelope encryption and versioned key rotation
- [ ] **PII Redaction:** Automatically scrub emails, tokens, secrets, phone numbers, and credentials across logs, OpenTelemetry spans, and LLM context payloads
- [ ] **Compliance Reports:** Generate exportable SOC2/ISO-aligned audit evidence bundles (access changes, policy denials, approval histories, key rotations)
      **Acceptance Criteria:** Cross-tenant, SSRF, secret-leak, and ABAC denial tests pass with 100% enforcement coverage.

#### Phase 68: Intelligent Model Routing, Context Window Management, Permission-Aware RAG, Long-Term Agent Memory, Prompt Versioning, A2A Protocol, Google Antigravity SDK Bridge & Human Feedback Loop

**Objective:** Upgrade NEXUS AI execution from static LLM calls to governed, cost-aware, interoperable, self-improving agent intelligence.
**Deliverables & Checklist:**

- [ ] **Intelligent Model Routing:** Route requests dynamically across local (Ollama) and cloud providers (OpenRouter, Groq, Gemini) based on task complexity, latency budget, cost tier, and provider health
- [ ] **Context Window Management:** Enforce token counting, priority-based prompt packing, conversation summarization, and safe truncation before every LLM invocation
- [ ] **Permission-Aware RAG:** Index operational runbooks/incidents with tenant and RBAC/ABAC ACL metadata so retrieval strictly filters documents authorized for the calling user/agent
- [ ] **Long-Term Agent Memory:** Persist episodic execution learnings and semantic entity memory scoped by `organizationId` and `agentId` with configurable retention/deletion policies
- [ ] **Prompt Versioning:** Store immutable prompt templates with semantic versions, changelog metadata, canary traffic split, and one-click rollback
- [ ] **A2A Protocol:** Implement Agent-to-Agent discovery cards (`/.well-known/agent.json`) and authenticated task delegation/streaming endpoints
- [ ] **Google Antigravity SDK Bridge:** Provide a typed adapter bridging NEXUS agents, tools, and policy gates with the Google Antigravity SDK runtime
- [ ] **Human Feedback Loop:** Capture operator thumbs-up/down, edit diffs, and root-cause corrections from `/approvals` and `/traces/[id]` into curated evaluation datasets
      **Acceptance Criteria:** Routing fallback, ACL-isolated RAG retrieval, prompt rollback, and A2A handshake tests pass.

#### Phase 69: Event-Driven Architecture, Event Sourcing, CQRS, Outbox Pattern, Rate/Quota Limits, Circuit Breaker, Bulkhead, Backpressure, Horizontal Worker Scaling, Leader Election/Locks & DR Automated Backups

**Objective:** Harden distributed coordination, fault isolation, and horizontal scalability under concurrent multi-tenant load.
**Deliverables & Checklist:**

- [ ] **Event-Driven Architecture:** Define versioned domain event contracts and typed internal/external event bus publishing
- [ ] **Event Sourcing:** Persist append-only execution domain events and deterministic state projection rebuilders
- [ ] **CQRS:** Separate transactional command handlers from denormalized read projections powering dashboard queries and execution search
- [ ] **Transactional Outbox Pattern:** Atomically persist outbox records alongside state mutations and relay them reliably with at-least-once delivery and idempotent consumers
- [ ] **Rate & Quota Limits:** Enforce per-tenant, per-user, and per-agent token/execution/request sliding-window quotas with HTTP `429` + `Retry-After`
- [ ] **Circuit Breaker:** Wrap external tool adapters and LLM providers in configurable open/half-open/closed circuit breakers with telemetry events
- [ ] **Bulkhead Isolation:** Partition worker concurrency pools and semaphore slots per organization and workload criticality to prevent noisy-neighbor starvation
- [ ] **Backpressure:** Monitor Temporal task queue depth and database pool saturation to shed or defer low-priority intake gracefully
- [ ] **Horizontal Worker Scaling & Leader Election:** Support multi-replica stateless workers using Redis/PostgreSQL advisory locks for singleton cron/outbox leadership
- [ ] **DR Automated Backups:** Schedule automated encrypted PostgreSQL/MongoDB snapshots with retention policies and periodic restore verification
      **Acceptance Criteria:** Outbox crash-recovery, circuit-breaker trip/recover, bulkhead isolation, and multi-worker lock contention tests pass.

#### Phase 70: SLO/SLA & Error Budgets, Real Fault-Injection Failure Lab, Real Agent Executor CI Evaluation Gate, Caching/Query Optimization, Load/Stress/Concurrency Tests & Reproducible Benchmark Report

**Objective:** Measure and prove production reliability, latency, AI quality, and recovery under real faults and sustained load.
**Deliverables & Checklist:**

- [ ] **SLO / SLA & Error Budgets:** Define availability, P95 latency, and workflow recovery SLOs with burn-rate calculations and budget exhaustion alerts
- [ ] **Real Fault-Injection Failure Lab:** Upgrade Failure Lab to inject real worker crashes, DB/Redis timeouts, LLM rate limits, and network faults (preserving explicit labeling when running in simulation mode)
- [ ] **Real Agent Executor CI Evaluation Gate:** Run CI evaluation suites against real agent execution pipelines (using deterministic replay or live test providers) and block merges on accuracy/policy regressions
- [ ] **Caching & Query Optimization:** Implement Redis cache-aside for hot agent/policy/tool reads, add composite DB indexes, eliminate `SELECT *`, and enforce keyset pagination
- [ ] **Load, Stress & Concurrency Tests:** Execute reproducible normal, peak, spike, and concurrent approval/idempotency tests against live API + worker instances
- [ ] **Reproducible Benchmark Report:** Publish scripted benchmark results (`scripts/benchmark.ts` -> `docs/evaluations/benchmark-report.md`) comparing baseline vs injected-fault recovery rates, P95 latency, and cost per task
      **Acceptance Criteria:** Evaluation CI gate blocks synthetic regressions, load tests meet P95 targets, and benchmark metrics reproduce from committed scripts.

#### Phase 71: Webhook Subscriptions, Plugin Architecture, NEXUS Ops Chrome Extension (MV3), SDK/CLI/Sandbox Updates, ADRs, Threat Model & DR Runbooks

**Objective:** Complete the developer and operator ecosystem with extensible integrations, browser tooling, and up-to-date architectural and operational documentation.
**Deliverables & Checklist:**

- [ ] **Webhook Subscriptions:** Allow tenants to register/manage event webhook endpoints with event filters, HMAC-SHA256 signatures, exponential retry backoff, and delivery logs
- [ ] **Plugin Architecture:** Define a versioned plugin manifest and lifecycle loader for custom tools, policy evaluators, and notification channels
- [ ] **NEXUS Ops Chrome Extension (MV3):** Build a Manifest V3 browser extension for instant pending-approval triage, live execution status badges, and deep-links to `/traces/[id]`
- [ ] **SDK, CLI & Sandbox Updates:** Update `@nexus/sdk`, `@nexus/cli`, and interactive sandbox examples to support webhook verification, API key rotation, A2A tasks, and Failure Lab triggers
- [ ] **Architecture Decision Records (ADRs 006+):** Document key architectural choices for Phases 66-71 (OIDC/ABAC, sandboxing, CQRS/outbox, model routing, MV3 extension)
- [ ] **Threat Model Update:** Expand `docs/threat-model/security-threats.md` to cover sandbox escapes, SSRF/egress bypass, A2A spoofing, MCP App XSS/CSP, and Chrome extension permissions
- [ ] **DR Runbooks:** Commit step-by-step disaster recovery, database restore, Temporal namespace recovery, and secret-compromise rotation runbooks in `docs/operations/`
      **Acceptance Criteria:** Extension builds cleanly under MV3, SDK/CLI integration tests pass, and ADRs/threat model/runbooks are reviewed and committed.

---

### Production Readiness Checklist (Cross-Phase Verification)

> Tracked honestly across Phases 66-71. Items remain unchecked until implemented and verified in code/CI.

#### Core

- [ ] Standalone Temporal worker executes real incident lifecycle agents (`TriageAgent` through `CompensationEngine`) when `DATABASE_URL` and LLM providers are configured
- [ ] PostgreSQL `execution_steps` and idempotency persistence survive worker crashes and process restarts
- [ ] Checkpoint resume signals or restarts Temporal workflows when Temporal is reachable and records fallback metadata honestly
- [ ] Event sourcing, CQRS read projections, and transactional outbox guarantee consistent state and event delivery
- [ ] Horizontal worker scaling, distributed leader election, bulkhead isolation, and backpressure protect multi-tenant throughput

#### Security

- [ ] CORS restricted to explicit `CORS_ORIGINS` and `FRONTEND_URL` allowlists in production (`credentials: true`)
- [ ] OAuth 2.0 / OIDC SSO, scoped API key rotation/revocation, and zero-trust ABAC policy evaluation enforced across all routes
- [ ] Secrets Vault injection and envelope encryption at rest prevent plaintext credential exposure
- [ ] High-risk agent tools execute inside isolated sandboxes with strict network egress allowlists and SSRF defenses
- [ ] PII redaction scrubs sensitive values from logs, OpenTelemetry traces, and LLM context payloads
- [ ] Compliance evidence exports, updated Threat Model, and security incident runbooks maintained

#### AI

- [ ] Intelligent model routing selects optimal local/cloud LLM providers with automatic fallback and circuit breaking
- [ ] Context window budgeting prevents token-limit overflows and isolates untrusted retrieved content
- [ ] Permission-aware RAG enforces tenant and user/agent ACL filtering before prompt assembly
- [ ] Long-term agent memory, prompt versioning/rollback, A2A protocol, Google Antigravity SDK bridge, and human feedback capture operate end-to-end
- [ ] MCP server exposes operational tools plus interactive MCP App UI (`ui://nexus/ops-panel.html`)

#### Observability

- [ ] OpenTelemetry traces correlate API requests, Temporal workflows, worker activities, LLM calls, and outbound webhooks via unified trace/request IDs
- [ ] Real outbound alert dispatchers (budgets, approvals, DLQ) log delivery outcomes and audit events
- [ ] Live Web UI (`/approvals`, `/dlq`, `/costs`, `/evaluations`, `/agents`, `/executions`, `/traces/[id]`) renders real `/api/v1/*` telemetry and truthful `Live API Connected` / `Offline Preview` indicators
- [ ] SLOs, error budget burn-rate alerts, and NEXUS Ops Chrome Extension (MV3) surface actionable operator visibility

#### AI-Quality

- [ ] Real agent executor evaluation suite runs in CI and gates merges against accuracy, hallucination, and policy-compliance thresholds
- [ ] Human feedback corrections feed directly into regression evaluation test cases
- [ ] Output Zod schema validation and grounding checks verify every agent step before side-effect execution

#### Testing

- [ ] Strict TypeScript (`tsc --noEmit`), ESLint, and Prettier pass across all workspaces with zero `any` regressions
- [ ] Unit, integration, and cross-tenant security tests cover worker durability, MCP tools/app, webhooks, and Web UI states
- [ ] Real fault-injection Failure Lab exercises live crashes, timeouts, and provider outages
- [ ] Load, stress, and concurrency suites verify P95 latency, duplicate prevention, and recovery targets with reproducible benchmarks

#### Deployment

- [ ] `/health/keepalive` endpoint, unref'd self-keepalive timer, and `.github/workflows/keep-alive.yml` cron (`*/10 * * * *`) monitor availability; always-on hosting must be configured separately
- [ ] Automated encrypted DR backups and documented restore runbooks tested on schedule
- [ ] CI/CD pipelines build, evaluate, scan, and deploy API, worker, web, MCP server, SDK, CLI, and Chrome extension artifacts

---

## Production Engineering Expansion: Phases 72-143

Added 2026-12-12. These 72 phases are planned work, not completed capabilities. Existing phases and uncommitted implementation require independent verification.

Execution rule: implement each phase, run its targeted and affected regression checks, debug failures, record observed evidence, then commit locally on master before the next phase. Push is deferred until the end. External deployment and live-provider claims require live evidence. Skipped tests do not count as passes.

CORS controls browser access. Cron monitoring and self-pings do not guarantee that a host never sleeps; always-on operation requires supported hosting configuration and capacity. No zero-downtime promise is made.

### Phase 72: Temporal outcome integrity

**Priority:** Priority 1: core
**Status:** Implemented; local worker and live Temporal outcome/replay checks passed. Production deployment and historical production replay remain unverified. Evidence: `docs/verification/phase-72.md`.

- [x] Implement: Workflow results distinguish blocked, compensated, failed and verified recovery; no placeholder health success.
- [ ] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [ ] Debug failures and repeat the relevant validators after the final edit.
- [ ] Record evidence and create a local master commit; do not push yet.

### Phase 73: Durable activity retries

**Priority:** Priority 1: core
**Status:** Implemented; local retry and replay tests passed. Evidence: `docs/verification/phase-73.md`.

- [x] Implement: Transient failures retry within bounded time; permanent policy failures terminate; replay tests prove deterministic execution.
- [ ] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [ ] Debug failures and repeat the relevant validators after the final edit.
- [ ] Record evidence and create a local master commit; do not push yet.

### Phase 74: Crash-safe idempotency

**Priority:** Priority 1: core
**Status:** Implemented and locally verified. Ambiguous external outcomes require reconciliation. Evidence: `docs/verification/phase-74.md`.

- [x] Implement: Concurrent attempts share a persistent unique operation key and never repeat committed external effects.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 75: Incident agent handoffs

**Priority:** Priority 1: core
**Status:** Implemented and locally verified. Evidence: `docs/verification/phase-75.md`.

- [x] Implement: Triage, investigation, RCA and remediation exchange validated tenant-scoped artifacts through the real execution path.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 76: Approval correlation

**Priority:** Priority 1: core
**Status:** Implemented and locally verified. Evidence: `docs/verification/phase-76.md`.

- [x] Implement: Approval signals bind tenant, execution, plan revision and expiry; stale or replayed decisions cannot authorize actions.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 77: Policy enforcement

**Priority:** Priority 1: core
**Status:** Implemented and locally verified; see docs/verification/phase-77.md.

- [x] Implement: Every tool invocation checks current agent identity, resource scope and approval state before execution.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 78: MCP transport integration

**Priority:** Priority 1: core
**Status:** Implemented and locally verified; see docs/verification/phase-78.md.

- [x] Implement: Authenticated MCP clients negotiate capabilities, enforce timeouts and validate tool schemas.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 79: Operational diagnostic tools

**Priority:** Priority 1: core
**Status:** Implemented and locally verified; see docs/verification/phase-79.md.

- [x] Implement: Two configured real read-only tools return source evidence with tenant isolation; unconfigured tools fail explicitly.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 80: Trace propagation

**Priority:** Priority 1: core
**Status:** Implemented and locally verified; see docs/verification/phase-80.md.

- [x] Implement: API, Temporal activities, agents and tools share OpenTelemetry trace context across retries.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 81: Token and cost accounting

**Priority:** Priority 1: core
**Status:** Implemented and locally verified; see docs/verification/phase-81.md.

- [x] Implement: Persist provider-reported usage with versioned prices and idempotent cost aggregation.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 82: Offline incident evaluations

**Priority:** Priority 1: core
**Status:** Implemented and locally verified; see docs/verification/phase-82.md.

- [x] Implement: Version representative incidents and expected evidence, policy decisions and recovery outcomes.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 83: CI evaluation regression gates

**Priority:** Priority 1: core
**Status:** Implemented and locally verified; see docs/verification/phase-83.md.

- [x] Implement: CI runs the real deterministic agent pipeline and fails on accuracy, grounding or policy regressions.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 84: OIDC authorization code flow

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; protocol and PostgreSQL state tests verified. See `docs/verification/phase-84.md`.

- [x] Implement: Validate issuer, audience, nonce, state and PKCE using discovery and rotating JWKS.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 85: OIDC sessions and logout

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; see `docs/verification/phase-85.md`.

- [x] Implement: Secure sessions expire and revoke correctly; tenant membership is resolved server-side.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 86: API key issuance and scopes

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; see `docs/verification/phase-86.md`.

- [x] Implement: Display new keys once, store only hashes and enforce tenant, scope and expiry on requests.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 87: API key rotation and revocation

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; see `docs/verification/phase-87.md`.

- [x] Implement: Overlap windows and immediate revocation work across replicas with auditable lifecycle events.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 88: Secrets provider abstraction

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; see `docs/verification/phase-88.md`.

- [x] Implement: Resolve secret references at runtime from configured vault providers without returning plaintext in APIs.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 89: Vault credential rotation

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally for mounted issuer-managed leases; see `docs/verification/phase-89.md`.

- [x] Implement: Short-lived credentials renew and rotate without process restart; revoked leases stop access.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 90: Encryption at rest

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally for encrypted mounted secrets; see `docs/verification/phase-90.md`.

- [x] Implement: Envelope encryption uses versioned managed keys and supports tested key rotation and decryption failure handling.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 91: TLS and service identity

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; see `docs/verification/phase-91.md` for transport scope and deployment requirements.

- [x] Implement: External and internal services validate TLS certificates and authenticated workload identities.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 92: Resource-level authorization

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; see `docs/verification/phase-92.md`.

- [x] Implement: Tenant and resource ABAC checks deny unknown actions and cross-tenant object references.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 93: Zero-trust service boundaries

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; see `docs/verification/phase-93.md` for production identity configuration.

- [x] Implement: Each API, worker, MCP and agent hop authenticates and authorizes its peer independently.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 94: Container agent isolation

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally for configured sandbox tools; see `docs/verification/phase-94.md`.

- [x] Implement: Tools run non-root with read-only roots, resource limits, dropped capabilities and enforced deadlines.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 95: Network egress enforcement

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally for container and remote tool egress; see `docs/verification/phase-95.md`.

- [x] Implement: Default-deny network policy blocks private, metadata and unapproved destinations including redirect and DNS bypasses.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 96: PII detection and redaction

**Priority:** Priority 2: advanced engineering
**Status:** Complete locally; see `docs/verification/phase-96.md` for covered boundaries and detection limits.

- [x] Implement: Logs, traces and model inputs redact configured PII patterns with tests for structured and nested payloads.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 97: Audit evidence exports

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-97.md.

- [x] Implement: Append-only security audit records support tenant-scoped exports, retention and access logs.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 98: Multi-provider gateway

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-98.md.

- [x] Implement: At least two configured providers implement streaming, cancellation, usage and normalized errors.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 99: Intelligent model routing

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-99.md.

- [x] Implement: Policy selects providers by capabilities, data residency, context limits, latency and cost budgets.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 100: Provider fallback

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-100.md.

- [x] Implement: Only retryable failures fail over; deadlines, cancellation and duplicate charges are bounded and recorded.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 101: Structured output validation

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-101.md.

- [x] Implement: Schema-invalid model output cannot reach tool execution; bounded repair is observable.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 102: RAG ingestion pipeline

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-102.md.

- [x] Implement: Versioned documents are chunked, embedded and deleted consistently with source provenance.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 103: Permission-aware retrieval

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-103.md.

- [x] Implement: Tenant and resource permissions filter candidates before context assembly and are rechecked after ACL changes.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 104: Long-term agent memory

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-104.md.

- [x] Implement: Tenant-scoped memory has explicit consent, retention, deletion and provenance controls.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 105: Context window budgeting

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-105.md.

- [x] Implement: Reserve output tokens, rank evidence and truncate safely without removing mandatory policy instructions.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 106: Prompt and context versions

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-106.md.

- [x] Implement: Executions record immutable prompt, context and configuration versions with tested rollback.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 107: Human feedback capture

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-107.md.

- [x] Implement: Authorized corrections link to execution evidence and become reviewed regression fixtures.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 108: Multi-agent messaging

**Priority:** Priority 2: advanced engineering
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-108.md.

- [x] Implement: Typed messages have authenticated sender, tenant scope, correlation and bounded delivery semantics.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 109: A2A task protocol

**Priority:** Priority 2: advanced engineering
**Status:** Implemented; PostgreSQL and HTTP contract tests verified. See `docs/verification/phase-109.md`.

- [x] Implement: Versioned agent capabilities, task lifecycle, cancellation and authenticated messages interoperate in contract tests.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 110: Domain event contracts

**Priority:** Priority 3: production quality
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-110.md.

- [x] Implement: Versioned event envelopes carry tenant, aggregate, sequence and correlation identifiers.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 111: Event sourcing

**Priority:** Priority 3: production quality
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-111.md.

- [x] Implement: Append-only events use optimistic concurrency and deterministic replay to rebuild aggregate state.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 112: CQRS projections

**Priority:** Priority 3: production quality
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-112.md.

- [x] Implement: Read models rebuild idempotently and expose lag without losing tenant boundaries.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 113: Transactional outbox

**Priority:** Priority 3: production quality
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-113.md.

- [x] Implement: State and event persist atomically; crash-safe relays and deduplicating consumers prove delivery.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 114: Rate limiting

**Priority:** Priority 3: production quality
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-114.md.

- [x] Implement: Shared per-tenant and per-principal limits return 429 and Retry-After consistently across replicas.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 115: Quota enforcement

**Priority:** Priority 3: production quality
**Status:** Implemented and verified locally. Evidence: docs/verification/phase-115.md.

- [x] Implement: Atomic request, execution and token reservations prevent concurrent budget overspend.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 116: Circuit breakers

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-116.md.

- [x] Implement: Providers and tools enforce closed, open and bounded half-open probes with observable recovery.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 117: Bulkhead isolation

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-117.md.

- [x] Implement: Per-tenant and workload concurrency pools prevent one tenant exhausting all capacity.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 118: Backpressure

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-118.md.

- [x] Implement: Queue and connection-pool saturation reject or defer intake with bounded pending work.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 119: Horizontal worker scaling

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-119.md.

- [x] Implement: Multiple workers safely consume one task queue; draining and rolling replacement preserve execution.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 120: Distributed locks and leaders

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-120.md.

- [x] Implement: Lease expiry, fencing and owner-safe unlock prevent stale leaders from mutating singleton work.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 121: Encrypted automated backups

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-121.md.

- [x] Implement: Scheduled database backups encrypt, verify integrity, enforce retention and report failure.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 122: Restore drills

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-122.md.

- [x] Implement: Restore isolated backups and Temporal persistence; measure achieved RPO and RTO.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 123: SLO and SLA definitions

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-123.md.

- [x] Implement: Availability, latency and recovery indicators distinguish measured SLOs from contractual commitments.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 124: Error budgets

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-124.md.

- [x] Implement: Windowed budget and multi-window burn calculations handle missing data and low traffic correctly.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 125: Alert delivery

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-125.md.

- [x] Implement: Deduplicated incident notifications retry with bounded delivery and operator-visible failures.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 126: Load testing

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-126.md.

- [x] Implement: Reproducible live API and worker load records throughput, error rates and percentile latency.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 127: Stress and soak testing

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-127.md.

- [x] Implement: Saturation and sustained-load runs identify capacity, leaks, recovery and safe operating limits.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 128: Concurrency testing

**Priority:** Priority 3: production quality
**Status:** Implemented; verified locally. See docs/verification/phase-128.md.

- [x] Implement: Concurrent approvals, idempotency, quotas and outbox consumers preserve invariants under real storage contention.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 129: Failure injection

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-129.md.

- [x] Implement: Isolated tests exercise worker death, database outage, provider throttling and recovery with recorded outcomes.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 130: Performance benchmarks

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-130.md.

- [x] Implement: Versioned scripts and environment metadata produce actual before-and-after measurements without fabricated targets.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 131: Query optimization

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-131.md.

- [x] Implement: Explain plans, composite indexes and keyset pagination reduce measured hot-query cost.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 132: Caching correctness

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-132.md.

- [x] Implement: Tenant-scoped cache keys, invalidation and bounded TTL preserve authorization and consistency.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 133: Graceful degradation

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-133.md.

- [x] Implement: Unavailable optional dependencies produce explicit degraded states; required safety dependencies fail closed.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 134: Health and readiness

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-134.md.

- [x] Implement: Liveness, readiness and dependency checks have deadlines and accurately distinguish unavailable from healthy.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 135: REST and OpenAPI contracts

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-135.md.

- [x] Implement: Public routes validate requests and responses with documented authentication, pagination and errors.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 136: TypeScript SDK

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-136.md.

- [x] Implement: Typed clients implement cancellation, pagination, retries and normalized errors against contract tests.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 137: CLI operations

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-137.md.

- [x] Implement: CLI supports incident, approval and execution workflows with safe credential references and nonzero failure exits.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 138: Webhook subscriptions

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-138.md.

- [x] Implement: Tenant-scoped subscriptions use signed deliveries, SSRF controls, secret rotation and retry/dead-letter management.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 139: Plugin lifecycle

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-139.md.

- [x] Implement: Versioned manifests declare permissions and load, disable and uninstall with isolation and compatibility validation.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 140: Integration and local sandbox

**Priority:** Priority 3: production quality
**Status:** Verified locally. See docs/verification/phase-140.md.

- [x] Implement: Reproducible local infrastructure and fixtures run real integration tests; CI rejects skipped required dependencies.
- [x] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [x] Debug failures and repeat the relevant validators after the final edit.
- [x] Record evidence and create a local master commit; do not push yet.

### Phase 141: ADRs and deployment runbooks

**Priority:** Priority 3: production quality
**Status:** Partially verified. See docs/verification/phase-141.md.

- [ ] Implement: Record implemented decisions and operator-tested deployment, rollback, rotation and disaster-recovery procedures.
- [ ] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [ ] Debug failures and repeat the relevant validators after the final edit.
- [ ] Record evidence and create a local master commit; do not push yet.

### Phase 142: CORS and always-on operations

**Priority:** Priority 3: production quality
**Status:** Partially verified. See docs/verification/phase-142.md.

- [ ] Implement: Exact origin allowlists and cron monitoring are tested; deployed minimum replicas and hosting policy are verified separately.
- [ ] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [ ] Debug failures and repeat the relevant validators after the final edit.
- [ ] Record evidence and create a local master commit; do not push yet.

### Phase 143: Production deployment acceptance

**Priority:** Priority 3: production quality
**Status:** Partially verified. See docs/verification/phase-143.md.

- [ ] Implement: Deploy frontend, API, workers and dependencies; run smoke, restore, security and SLO checks before final push approval/status.
- [ ] Verify: exercise success, denial/failure and recovery cases for this phase; run affected regressions and record commands/results.
- [ ] Debug failures and repeat the relevant validators after the final edit.
- [ ] Record evidence and create a local master commit; do not push yet.
