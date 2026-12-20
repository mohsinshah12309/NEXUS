# NEXUS — AI Agent Reliability & Operations Platform

> **TypeScript portfolio project for AI-assisted incident investigation and human-approved recovery on an isolated test service.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org/)
[![NestJS](https://img.shields.io/badge/NestJS-10.x-red?logo=nestjs)](https://nestjs.com/)
[![Next.js](https://img.shields.io/badge/Next.js-14-black?logo=nextdotjs)](https://nextjs.org/)
[![Temporal](https://img.shields.io/badge/Temporal-Durable-blue)](https://temporal.io/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-green?logo=mongodb)](https://www.mongodb.com/atlas)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-blue?logo=postgresql)](https://supabase.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

## Live Deployment

- **Frontend (Vercel):** https://nexus-ten-olive-87.vercel.app/dashboard
- **API Health Proxy:** `GET https://nexus-ten-olive-87.vercel.app/health`
- **API, database and worker readiness:** [Live probe](https://nexus-api-dvb9.onrender.com/api/v1/health/ready)
- **Demo evidence and limitations:** [Showcase verification](./docs/showcase-verification.md)

---

## The Problem

AI agents can execute complex business tasks, but organizations cannot blindly trust them with production operations because of:

- **Hallucinations** → wrong actions taken
- **Failed tool calls** → broken state, duplicate charges, duplicate tickets
- **Security risks** → agents accessing tools they shouldn't
- **No observability** → no trace of what the agent actually did
- **No evaluation** → no proof the agent is improving or regressing
- **No durability** → server restart = lost workflow state

## The Solution

NEXUS provides one control plane for trustworthy AI agent operations:

| Capability                         | What It Does                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------- |
| **Durable Execution**              | Temporal-powered workflows that survive server restarts and resume from checkpoints |
| **Agent Identity & Permissions**   | Every agent has its own least-privilege identity; no inherited admin rights         |
| **Human-in-the-Loop**              | Approval gates before any sensitive action executes                                 |
| **Policy-as-Code**                 | Deterministic policy engine evaluates every action before execution                 |
| **Observability**                  | OpenTelemetry distributed traces for every agent decision, tool call, and error     |
| **Evaluation Framework**           | Offline + online evaluations with CI quality gates and regression detection         |
| **Failure Lab**                    | Chaos engineering for AI agents — inject timeouts, crashes, prompt injection        |
| **Cost Governance**                | Organization budgets, per-agent limits, automatic suspension                        |
| **Production Readiness Scorecard** | Mandatory release gates before agents deploy to production                          |
| **Developer SDK & CLI**            | `@nexus/sdk` npm package and `nexus` CLI for programmatic access                    |

## Architecture

```
┌─────────────┐      ┌──────────────────┐      ┌─────────────────┐
│   React     │      │   NestJS API     │      │  PostgreSQL     │
│   (Vercel)  │─────▶│   (Render)       │─────▶│  (Supabase Free)│
│             │      │                  │      │  + Temporal       │
└─────────────┘      └──────────────────┘      └─────────────────┘
       │                       │
       │                       ▼
       │              ┌──────────────────┐
       │              │   MongoDB Atlas  │
       │              │   (M0 Free)      │
       │              │  Logs & Audits   │
       │              └──────────────────┘
       │
       ▼
  Ollama / Groq
  (Free LLM)
```

**Polyglot persistence:**

- **MongoDB Atlas (M0 Free):** Agent configs, execution logs, audit trails, evaluations
- **PostgreSQL (Supabase Free):** Temporal workflow state, users, RBAC, workflow versions

## Tech Stack

| Layer                 | Technology                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------ |
| **Frontend**          | Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, Lucide Icons                  |
| **Backend**           | NestJS 10, TypeScript, Zod, Express (`trust proxy`, CORS, `@nestjs/throttler`)             |
| **Durable Workflows** | Temporal (TypeScript SDK), PostgreSQL (`worker_heartbeats` + execution checkpoints)        |
| **Document Store**    | MongoDB Atlas (M0 Free)                                                                    |
| **AI/LLM Gateway**    | Ollama (local default), OpenRouter (`:free` fallback), Groq, OpenAI-compatible + A2A/RAG   |
| **Observability**     | OpenTelemetry (`OTLPTraceExporter` / Console), W3C `traceparent`, SLO & Error Budgets      |
| **Integrations**      | Model Context Protocol (`@modelcontextprotocol/sdk` + `ui://nexus/ops-panel.html`), n8n    |
| **CI/CD**             | GitHub Actions (`ci.yml`, `cd.yml`, `evaluations.yml`, `security.yml`, `keep-alive.yml`)   |
| **Hosting**           | Vercel Free (Frontend), Render Free (API), Oracle Cloud Always Free ARM / Docker (Workers) |

## Repository Structure

```
NEXUS/
├── apps/
│   ├── api/              # NestJS backend API
│   ├── web/              # Next.js frontend dashboard
│   ├── worker/           # Temporal workers
│   └── mcp-server/       # Model Context Protocol server
├── packages/
│   ├── shared/           # Shared TypeScript types
│   ├── contracts/        # Zod validation schemas
│   ├── ai-core/          # LLM provider abstraction
│   ├── agent-runtime/    # Agent execution engine
│   ├── tool-registry/    # Tool definitions
│   ├── policy-engine/    # Permissions & approval gates
│   ├── observability/    # OpenTelemetry tracing
│   ├── evaluations/      # Evaluation framework
│   ├── sdk/              # Typed @nexus/sdk client package
│   └── cli/              # nexus operations CLI
├── infrastructure/
│   ├── docker/           # Docker Compose
│   └── github-actions/   # CI/CD
├── docs/
│   ├── architecture/     # System design docs
│   ├── adr/              # Architecture Decision Records (001-009)
│   ├── threat-model/     # Security threat modeling
│   ├── n8n/workflows/    # Importable n8n automation workflows
│   ├── operations/       # Deployment & disaster-recovery runbooks
│   ├── runbooks/         # Release rollback & operator procedures
│   └── verification/     # Phase-by-phase verification records (72-143)
├── scripts/              # Automation, DR backup/restore, benchmark & CI eval scripts
├── tests/                # Unit, integration, functional, security & regression suites
├── PHASES.md             # 143 implementation phases & single-source-of-truth status
├── performance-optimization.md
├── security-optimization.md
├── engineering-principles.md
└── README.md
```

## Implementation Roadmap (`PHASES.md`)

NEXUS tracks **143 phases** across foundation, core durability, enterprise zero-trust security, advanced AI engineering, distributed systems resilience, and production operations:

1. **Foundation & Core Platform (Phases 1–65):** Monorepo, polyglot DBs, NestJS API, Temporal workflows, incident agents, policy engine, OTel tracing, evaluations, Next.js UI, MCP server, SDK, CLI, CI/CD.
2. **Core Runtime Wiring, MCP App, CORS & Live UI (Phase 66):** PostgreSQL worker history, real agent wiring, Temporal resume continuation, outbound webhooks, `ui://nexus/ops-panel.html`, keep-alive crons, and live Web UI `/api/v1/*` sync.
3. **Production Engineering Expansion (Phases 72–143):**
   - **Priority 1 — Core (72–83):** Outcome integrity, bounded retries, crash-safe idempotency, agent handoffs, approval correlation, policy enforcement, MCP transport/tools, trace propagation, token/cost accounting, CI evaluation gates.
   - **Priority 2 — Advanced Engineering (84–109):** OIDC PKCE/JWKS, API key lifecycle, Secrets Vault, envelope encryption, ABAC, container sandboxing, network egress/SSRF, PII redaction, intelligent model routing, RAG + permission-aware retrieval, long-term memory, prompt versioning, human feedback loop, A2A protocol.
   - **Priority 3 — Production Quality (110–143):** Event sourcing, CQRS, transactional outbox, rate limiting, quotas, circuit breakers, bulkheads, backpressure, worker scaling & heartbeat monitoring, distributed locks, automated backups & restore drills, SLOs/error budgets, load/stress/concurrency suites, ADRs `006`–`009`, DR runbooks, and CORS/keep-alive ops.

See [`PHASES.md`](./PHASES.md) for the complete checklist and verification status.

## Key Engineering Documents

| Document                                                                         | Purpose                                                                  |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [`PHASES.md`](./PHASES.md)                                                       | 143 implementation phases, capability matrix, and verification tracking  |
| [`docs/operations/deployment.md`](./docs/operations/deployment.md)               | \$0/month deployment guide (Vercel, Render, Oracle ARM, Supabase, Atlas) |
| [`docs/operations/disaster-recovery.md`](./docs/operations/disaster-recovery.md) | Step-by-step PostgreSQL, Temporal, and secret-rotation DR runbook        |
| [`performance-optimization.md`](./performance-optimization.md)                   | Performance SLAs, caching, load testing, monitoring                      |
| [`security-optimization.md`](./security-optimization.md)                         | Auth, RBAC/ABAC, policy-as-code, prompt injection defense, audit         |
| [`engineering-principles.md`](./engineering-principles.md)                       | TypeScript principles, testing, CI/CD, code review, observability        |

## Quick Start (Local Development)

```bash
# 1. Clone the repository
git clone https://github.com/mohsinshah12309/NEXUS.git
cd NEXUS

# 2. Install workspace dependencies
npm install

# 3. Start local infrastructure (optional if using Atlas + Supabase; requires Docker Desktop)
npm run dev:infrastructure
# Or include local Ollama LLM: npm run dev:infrastructure:llm
# Or via bash/Makefile: ./scripts/start-local.sh  |  make infra

# 4. Configure environment variables
cp .env.example .env
# Or for local Docker services: cp .env.local.example .env.local

# 5. Verify TypeScript, linting, formatting, tests, and build (Node.js 22 or later)
npm run type-check
npm run lint
npm run format:check
npm test
npm run build

# 6. Verify MongoDB & PostgreSQL connectivity
npx tsx scripts/verify-mongo.ts
npx tsx scripts/verify-postgres.ts

# 7. Run the API, frontend, and Temporal worker
npm run dev
# Or run individually:
npm run dev:api        # or: cd apps/api && npm run start:dev
npm run dev:web
npm run dev:worker
npm run n8n:start      # Launch local n8n (D:\n8n-global) for docs/n8n/workflows
# API Health: http://localhost:3001/health | Swagger UI: http://localhost:3001/api/docs | API: /api/v1/{auth,organizations,users,agents,executions}
```

> **Note:** Local Docker services expose PostgreSQL (`5432` with `nexus_relational` & `nexus_temporal`), Temporal (`7233`), Temporal UI (`8080`), Redis (`6379`), MongoDB (`27017`), and optional Ollama (`11434`, `--profile llm`).

## Environment Variables

| Variable                 | Required | Description                                                     |
| ------------------------ | -------- | --------------------------------------------------------------- |
| `MONGODB_URI`            | Yes      | MongoDB Atlas connection string                                 |
| `DATABASE_URL`           | Yes      | PostgreSQL (Supabase/Neon/Local) connection string              |
| `JWT_SECRET`             | Yes      | 32+ character random secret                                     |
| `LLM_PROVIDER`           | No       | `ollama`, `openrouter`, `groq`, or `openai` (default: `ollama`) |
| `LLM_FALLBACK_PROVIDERS` | No       | Comma-separated fallback chain (e.g. `openrouter,groq`)         |
| `OPENROUTER_API_KEY`     | No       | OpenRouter API key (supports `:free` models)                    |
| `GROQ_API_KEY`           | No       | Groq API key (free tier)                                        |
| `TEMPORAL_ADDRESS`       | No       | `localhost:7233` (local) or hosted                              |
| `CORS_ORIGINS`           | No       | Comma-separated canonical HTTPS origins for production API CORS |
| `N8N_WEBHOOK_URL`        | No       | Outbound webhook URL for n8n incident intake                    |
| `KEEPALIVE_PING_URL`     | No       | Optional self-keepalive URL (`GET /health/keepalive`)           |
| `PORT`                   | No       | `3001` (API) / `3000` (Web)                                     |

## Security

NEXUS follows a **Zero Trust** security model:

- Every agent has its own least-privilege identity
- Policy-as-code engine evaluates every action before execution
- Human-in-the-loop approvals for high-risk operations
- Prompt injection defense with input sanitization and output validation
- Full audit trail for every action
- Multi-tenant isolation with row-level security

See [`security-optimization.md`](./security-optimization.md) for the complete security plan.

## Performance

Target SLAs:

- API P95 response: < 200ms (cached), < 500ms (uncached)
- Workflow start: < 2 seconds
- LLM tool call P95: < 5 seconds
- Dashboard load: < 3 seconds

See [`performance-optimization.md`](./performance-optimization.md) for the complete performance plan.

## Evaluation Results

NEXUS includes a reproducible evaluation framework with 50+ test scenarios:

| Metric                | Target  |
| --------------------- | ------- |
| Workflow success rate | 90%+    |
| Policy enforcement    | 100%    |
| Duplicate prevention  | 100%    |
| Recovery rate         | 95%+    |
| Cost per task         | < $0.10 |

See [`engineering-principles.md`](./engineering-principles.md) for the metrics methodology.

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/phase-XX`)
3. Implement the phase following [`PHASES.md`](./PHASES.md)
4. Write tests and update documentation
5. Commit and push (`git push origin feature/phase-XX`)
6. Open a Pull Request

## License

MIT License — see [LICENSE](LICENSE) for details.

## About

Built by **Mohsin Shah** — demonstrating production-grade TypeScript engineering, distributed systems, AI agent reliability, and platform engineering skills.

**Live Frontend:** https://nexus-ten-olive-87.vercel.app/dashboard  
**API Health:** https://nexus-ten-olive-87.vercel.app/health  
**Repository:** https://github.com/mohsinshah12309/NEXUS

---

_"Not another chatbot wrapper. A reliability platform for AI agents that perform real business operations."_
