# NEXUS — AI Agent Reliability & Operations Platform

> **TypeScript-native enterprise platform for building, governing, observing, evaluating, and recovering AI agents that perform real business operations.**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org/)
[![NestJS](https://img.shields.io/badge/NestJS-10.x-red?logo=nestjs)](https://nestjs.com/)
[![Next.js](https://img.shields.io/badge/Next.js-14-black?logo=nextdotjs)](https://nextjs.org/)
[![Temporal](https://img.shields.io/badge/Temporal-Durable-blue)](https://temporal.io/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-green?logo=mongodb)](https://www.mongodb.com/atlas)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Supabase-blue?logo=postgresql)](https://supabase.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

## Live Demo _(Planned — Phase 62)_

- **Frontend:** https://nexus.vercel.app (Vercel Hobby — free)
- **Backend API:** https://nexus-api.onrender.com (Render Free — free)
- **API Health:** `GET https://nexus-api.onrender.com/health`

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

| Layer                 | Technology                                                             |
| --------------------- | ---------------------------------------------------------------------- |
| **Frontend**          | Next.js 14, TypeScript, Tailwind CSS, shadcn/ui, React Flow            |
| **Backend**           | NestJS, TypeScript, Zod                                                |
| **Durable Workflows** | Temporal (TypeScript SDK), PostgreSQL                                  |
| **Document Store**    | MongoDB Atlas (M0 Free)                                                |
| **AI/LLM**            | Vercel AI SDK, Ollama (local), Groq (free tier)                        |
| **Observability**     | OpenTelemetry, SigNoz (self-hosted)                                    |
| **Integrations**      | Model Context Protocol (MCP)                                           |
| **CI/CD**             | GitHub Actions                                                         |
| **Hosting**           | Vercel (frontend), Render (backend), Oracle Cloud (optional self-host) |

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
│   ├── architecture/
│   ├── adr/              # Architecture Decision Records
│   ├── threat-model/
│   ├── n8n/workflows/    # Importable n8n automation workflows
│   └── operations/
├── scripts/
├── tests/
├── phases.md             # 65 implementation phases
├── performance-optimization.md
├── security-optimization.md
├── engineering-principles.md
└── README.md
```

## 65 Implementation Phases

The project is organized into 65 detailed phases across 9 tiers (currently completed through **Phase 17**):

1. **Foundation & Infrastructure** (Phases 1-7)
2. **Backend Core & Durable Execution** (Phases 8-13)
3. **Workflow Engine & Agent Execution** (Phases 14-19)
4. **Incident Investigation Workflow** (Phases 20-27)
5. **Reliability & Recovery** (Phases 28-35)
6. **Observability & Cost** (Phases 36-40)
7. **Evaluation & Quality** (Phases 41-48)
8. **Frontend & Developer Experience** (Phases 49-54)
9. **Integrations & Advanced Features** (Phases 55-65)

See [`phases.md`](./phases.md) for detailed phase descriptions, acceptance criteria, and status tracking.

## Key Engineering Documents

| Document                                                       | Purpose                                                           |
| -------------------------------------------------------------- | ----------------------------------------------------------------- |
| [`phases.md`](./phases.md)                                     | 65 detailed implementation phases with acceptance criteria        |
| [`performance-optimization.md`](./performance-optimization.md) | Performance SLAs, caching, load testing, monitoring               |
| [`security-optimization.md`](./security-optimization.md)       | Auth, RBAC, policy-as-code, prompt injection defense, audit       |
| [`engineering-principles.md`](./engineering-principles.md)     | TypeScript principles, testing, CI/CD, code review, observability |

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

# 5. Verify TypeScript, linting, formatting, tests, and build
npm run type-check
npm run lint
npm run format:check
npm test
npm run build

# 6. Verify MongoDB & PostgreSQL connectivity
npx tsx scripts/verify-mongo.ts
npx tsx scripts/verify-postgres.ts

# 7. Run API and Frontend in development mode
npm run dev
# Or run individually:
npm run dev:api        # or: cd apps/api && npm run start:dev
npm run dev:web
npm run n8n:start      # Launch local n8n (D:\n8n-global) for docs/n8n/workflows
# API Health: http://localhost:3000/health | Swagger UI: http://localhost:3000/docs | API: /api/v1/{auth,organizations,users,agents,executions}
```

> **Note:** Local Docker services expose PostgreSQL (`5432` with `nexus_relational` & `nexus_temporal`), Temporal (`7233`), Temporal UI (`8080`), Redis (`6379`), MongoDB (`27017`), and optional Ollama (`11434`, `--profile llm`).

## Environment Variables

| Variable           | Required | Description                                  |
| ------------------ | -------- | -------------------------------------------- |
| `MONGODB_URI`      | Yes      | MongoDB Atlas connection string              |
| `DATABASE_URL`     | Yes      | PostgreSQL (Supabase/Neon) connection string |
| `JWT_SECRET`       | Yes      | 32+ character random secret                  |
| `LLM_PROVIDER`     | No       | `ollama` or `groq` (default: `ollama`)       |
| `GROQ_API_KEY`     | No       | Groq API key (free tier)                     |
| `TEMPORAL_ADDRESS` | No       | `localhost:7233` (local) or hosted           |
| `PORT`             | No       | `3000`                                       |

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
3. Implement the phase following [`phases.md`](./phases.md)
4. Write tests and update documentation
5. Commit and push (`git push origin feature/phase-XX`)
6. Open a Pull Request

## License

MIT License — see [LICENSE](LICENSE) for details.

## About

Built by **Mohsin Shah** — demonstrating production-grade TypeScript engineering, distributed systems, AI agent reliability, and platform engineering skills.

**Live Demo:** https://nexus.vercel.app  
**API:** https://nexus-api.onrender.com/health  
**Repository:** https://github.com/mohsinshah12309/NEXUS

---

_"Not another chatbot wrapper. A reliability platform for AI agents that perform real business operations."_
