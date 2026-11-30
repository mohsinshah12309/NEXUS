# NEXUS — Performance Optimization Plan

## 1. Performance Goals & SLAs

| Metric                        | Target                               | Measurement               |
| ----------------------------- | ------------------------------------ | ------------------------- |
| API P95 response time         | < 200ms (cached), < 500ms (uncached) | OpenTelemetry + SigNoz    |
| Workflow start latency        | < 2 seconds                          | Temporal + API            |
| LLM tool call P95             | < 5 seconds                          | Agent runtime             |
| Approval decision propagation | < 1 second                           | WebSocket/polling         |
| Dashboard initial load        | < 3 seconds (3G simulation)          | Lighthouse                |
| Concurrent executions         | 50+ per organization                 | Load testing              |
| Memory usage per worker       | < 512 MB                             | Node.js process           |
| Database query P95            | < 100ms                              | PostgreSQL slow query log |

---

## 2. Performance Optimization Strategies

### 2.1 Backend (NestJS + TypeScript)

#### Caching Strategy

- **Redis caching layer** for:
  - Agent configurations (TTL: 5 minutes)
  - Tool schemas (TTL: 10 minutes)
  - Organization metadata (TTL: 15 minutes)
  - Policy decisions (TTL: 1 minute, deterministic)
- **Cache invalidation**: On agent update, tool update, or policy change
- **Cache-aside pattern**: Application checks cache first, falls back to DB, writes back to cache
- **Cache key pattern**: `nexus:{orgId}:{resourceType}:{resourceId}`

#### Database Optimization (PostgreSQL + MongoDB)

- **Indexes**:
  - `executions(organizationId, status, createdAt)` — dashboard queries
  - `execution_steps(executionId, stepName)` — trace inspection
  - `agents(organizationId, status)` — agent listing
  - `audit_logs(organizationId, createdAt)` — audit queries
  - `approval_requests(organizationId, status)` — pending approvals
- **Query optimization**:
  - Avoid `SELECT *` — select only needed columns
  - Use `EXPLAIN ANALYZE` for slow queries
  - Pagination with cursor-based (keyset) pagination, not OFFSET
  - Connection pooling: `maxPoolSize: 20`, `minPoolSize: 5`
- **MongoDB Atlas M0**:
  - 512 MB limit — archive old executions (>90 days) to cold storage
  - Compound indexes on frequently queried fields
  - TTL indexes on temporary data (idempotency keys, temp logs)

#### API Layer Optimization

- **Response compression**: `compression` middleware (gzip/brotli)
- **Payload minimization**: Return only required fields, use field selection (`?fields=id,name`)
- **Batch endpoints**: `POST /executions/batch` for multiple operations
- **WebSocket for real-time**: Approval status updates, execution progress (Socket.IO or native WS)
- **Request deduplication**: In-flight request dedup (same URL + body = return same promise)

### 2.2 Frontend (Next.js + React)

#### Bundle Optimization

- **Code splitting**: Route-based splitting with Next.js App Router
- **Dynamic imports**: Heavy components (React Flow, charts) loaded on demand
- **Tree shaking**: Remove unused shadcn/ui components
- **Bundle analysis**: `@next/bundle-analyzer` in CI, alert if > 500 KB JS
- **Image optimization**: Next.js Image component with WebP/AVIF, lazy loading

#### Rendering Optimization

- **Server Components**: Default for data fetching, Client Components only for interactivity
- **Suspense boundaries**: Show skeletons while data loads
- **Virtual scrolling**: Long lists (executions, audit logs) use `react-window`
- **Memoization**: `React.memo` for expensive components (ExecutionTrace, PolicyMatrix)
- **Debounced search**: 300ms debounce on search inputs

#### Data Fetching

- **SWR or React Query**: Stale-while-revalidate, automatic refetch on focus
- **Request deduplication**: Same query deduped automatically
- **Optimistic updates**: Approval decisions update UI before server confirmation
- **Prefetching**: Hover prefetch for execution detail pages

### 2.3 AI/LLM Performance

#### Model Selection

- **Local models (Ollama)**: `llama3.1:8b` for development (free, no latency from API)
- **Cloud free tier**: Groq (`llama3-8b-8192`) for ultra-low latency inference
- **Model routing**: Simple tasks → smaller model, complex reasoning → larger model
- **Temperature**: 0.1 for deterministic tasks (tool calling), 0.7 for synthesis

#### Prompt Optimization

- **System prompt caching**: Cache compiled prompts per agent version
- **Few-shot examples**: Embedded in prompt, not fetched per call
- **Context window management**: Truncate conversation history, keep last 10 turns
- **Structured output**: Zod validation on LLM output, no post-processing

#### Token Optimization

- **Token counting**: Count before every LLM call, reject if > limit
- **Response truncation**: Limit output tokens to 1000 for tool-calling agents
- **Embedding caching**: Cache semantic search results (if using pgvector)

---

## 3. Load Testing Plan

### 3.1 Test Scenarios

| Scenario    | Users          | Ramp-up | Duration | Target          |
| ----------- | -------------- | ------- | -------- | --------------- |
| Normal load | 50 concurrent  | 5 min   | 30 min   | P95 < 500ms     |
| Peak load   | 200 concurrent | 10 min  | 15 min   | P95 < 1s        |
| Spike load  | 500 concurrent | 1 min   | 5 min    | No crashes      |
| Soak test   | 100 concurrent | 5 min   | 4 hours  | No memory leaks |

### 3.2 Tools

- **Artillery** or **k6** for load testing
- **Locust** for distributed load generation
- **GitHub Actions**: Run load tests on schedule (weekly)

### 3.3 Load Test Script Example

```typescript
// scripts/load-test.ts
import { execSync } from 'child_process';

// Run 50 concurrent users creating incidents
execSync('artillery run load-tests/incident-flow.yml', { stdio: 'inherit' });
```

---

## 4. Performance Monitoring

### 4.1 Key Dashboards (SigNoz / Self-hosted)

1. **API Performance**: Request rate, error rate, duration (P50/P95/P99)
2. **Database Performance**: Query duration, connection pool usage, slow queries
3. **Worker Performance**: Temporal workflow duration, activity retries, worker latency
4. **LLM Performance**: Tokens per second, cost per execution, model latency
5. **Frontend Performance**: LCP, FID, CLS (Web Vitals)

### 4.2 Alerts

- P95 API latency > 1 second for 5 minutes
- Error rate > 1% for 5 minutes
- Database connection pool > 80% utilization
- Memory usage > 80% for 10 minutes
- LLM cost > budget threshold

---

## 5. Bottleneck Resolution Playbook

| Symptom           | Likely Cause         | Fix                                     |
| ----------------- | -------------------- | --------------------------------------- |
| High API latency  | Unindexed DB query   | Add index, review EXPLAIN               |
| Memory growth     | Unclosed connections | Connection pooling, close on shutdown   |
| Slow dashboard    | Large payload        | Pagination, field selection             |
| LLM timeout       | Large context window | Truncate history, smaller model         |
| Workflow stuck    | Worker down          | Temporal auto-redelivery, health checks |
| Duplicate actions | Missing idempotency  | Idempotency keys on all mutations       |

---
