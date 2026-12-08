# NEXUS Deployment & Operations Runbook

> **Status Note (Honest Verification Boundary):** All deployment manifests ([render.yaml](file:///D:/Projects/NEXUS/render.yaml), [vercel.json](file:///D:/Projects/NEXUS/vercel.json), [apps/api/Dockerfile](file:///D:/Projects/NEXUS/apps/api/Dockerfile), [apps/worker/Dockerfile](file:///D:/Projects/NEXUS/apps/worker/Dockerfile)) and CI/CD workflows ([cd.yml](file:///D:/Projects/NEXUS/.github/workflows/cd.yml)) are checked into version control and validated locally. Live cloud provisioning on Vercel, Render, Supabase, MongoDB Atlas, and Temporal Cloud/Oracle ARM requires external cloud credentials and has **not** been executed from this local workspace.

## 1. \$0/Month Free Production Architecture & Target Domains

| Component                       | Platform                                         | Target Domain / Endpoint               | TLS / SSL                             | Monthly Cost |
| ------------------------------- | ------------------------------------------------ | -------------------------------------- | ------------------------------------- | ------------ |
| Frontend Dashboard (`apps/web`) | Vercel Hobby (Next.js 14)                        | `https://nexus.vercel.app`             | Automatic (Vercel Edge Let's Encrypt) | **\$0/mo**   |
| Backend API (`apps/api`)        | Render Free Web Service (`nexus-api`)            | `https://nexus-api.onrender.com`       | Automatic (Render Let's Encrypt)      | **\$0/mo**   |
| Temporal + Worker + n8n         | Oracle Cloud Always Free ARM (4 OCPU, 24 GB RAM) | Private VPC / SSH or Cloudflare Tunnel | mTLS / Tunnel TLS                     | **\$0/mo**   |
| Relational DB & Vector Store    | Supabase Free Project (`pgvector`)               | `DATABASE_URL` (`?sslmode=require`)    | Required SSL (`PG_SSL=true`)          | **\$0/mo**   |
| Execution Traces & Logs         | MongoDB Atlas M0 Free Cluster                    | `MONGODB_URI` (`mongodb+srv://`)       | TLS 1.2+                              | **\$0/mo**   |
| LLM Inference                   | OpenRouter `:free` + Groq Free + local Ollama    | `OPENROUTER_API_KEY` / `GROQ_API_KEY`  | HTTPS / Local                         | **\$0/mo**   |

> **Important Render Free Tier Note:** Render's `$0` free plan supports `type: web` (`nexus-api`), while standalone `type: worker` requires a paid plan (`starter`). For a strictly **\$0/month** stack, run `nexus-worker`, Temporal (`temporalio/auto-setup:1.25.2`), and self-hosted `n8n` via Docker on an **Oracle Cloud Always Free ARM VM**, set `OPENROUTER_API_KEY` / `GROQ_API_KEY` on Render (`LLM_PROVIDER=openrouter`), and optionally set `N8N_WEBHOOK_URL` so new incidents notify your n8n instance.

## 2. Backend Deployment on Render (`render.yaml`)

1. Create a new **Render Blueprint** connected to `mohsinshah12309/NEXUS` (`master` branch).
2. Render reads [render.yaml](file:///D:/Projects/NEXUS/render.yaml) and provisions `nexus-api` (Free tier) and optional `nexus-worker` from [apps/api/Dockerfile](file:///D:/Projects/NEXUS/apps/api/Dockerfile) and [apps/worker/Dockerfile](file:///D:/Projects/NEXUS/apps/worker/Dockerfile).
3. Configure the `sync: false` secrets in the Render Dashboard:
   - `DATABASE_URL`: Supabase Postgres pooled connection string (`?sslmode=require`)
   - `MONGODB_URI`: MongoDB Atlas M0 SRV connection string
   - `TEMPORAL_ADDRESS`: Temporal host (`temporal.internal:7233` or Oracle ARM IP/domain)
   - `JWT_SECRET`: High-entropy random string (>= 32 chars)
   - `OPENROUTER_API_KEY`: OpenRouter free-tier API key (`LLM_PROVIDER=openrouter`, e.g. `meta-llama/llama-3.3-70b-instruct:free`)
   - `GROQ_API_KEY`: Groq free-tier API key (`llama-3.1-8b-instant` fallback)
   - `N8N_WEBHOOK_URL`: Optional webhook URL pointing to your n8n workflow trigger
4. Confirm Render's health monitor polls `GET https://nexus-api.onrender.com/health` and returns HTTP `200`.

## 3. Frontend Deployment on Vercel (`vercel.json`)

1. Import `mohsinshah12309/NEXUS` into Vercel.
2. Root configuration is defined in [vercel.json](file:///D:/Projects/NEXUS/vercel.json) (`framework: nextjs`, builds workspace `@nexus/web`, enforces `X-Frame-Options: DENY`, `HSTS`, `nosniff`, and `Permissions-Policy` headers).
3. Configure Vercel Environment Variables:
   - `NEXT_PUBLIC_API_URL=https://nexus-api.onrender.com`
4. Auto-deploy triggers on push to `master` via Vercel GitHub integration or [cd.yml](file:///D:/Projects/NEXUS/.github/workflows/cd.yml) (`VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`).

## 4. Managed Databases & Self-Hosted Temporal

- **Supabase PostgreSQL:** Enable the `vector` (`pgvector`) extension and run `infrastructure/docker/postgres/init-databases.sql` schemas for relational tables. Keep `PG_MAX_CONNECTIONS <= 20` on free tier.
- **MongoDB Atlas M0:** Restrict IP access list cleanly or configure VPC/private access where supported, and bind `MONGODB_DB_NAME=nexus`.
- **Temporal (Render Private Service or Oracle Cloud Free ARM):** Deploy `temporalio/auto-setup:1.25.2` pointing `DB=postgres12` and `POSTGRES_SEEDS` to a dedicated Temporal database (`nexus_temporal`, `nexus_temporal_visibility`). Expose port `7233` only to `nexus-api` and `nexus-worker`.

## 5. CI/CD Verification & One-Click Rollback

1. Automated release pushes images to GHCR (`ghcr.io/<owner>/nexus-api:<sha>` and `nexus-worker:<sha>`) and invokes Render deploy hooks + `/health` polling (`cd.yml`).
2. **One-click rollback:** Trigger **GitHub Actions -> `CD Production & Rollback Pipeline` -> Run workflow**, set `rollback_commit_sha` to the last healthy commit SHA, and execute. No rebuild is required; Render pulls the immutable GHCR tag directly.
3. Post-deploy health verification:
   ```bash
   curl -fsS https://nexus-api.onrender.com/health
   curl -fsSI https://nexus.vercel.app
   ```
