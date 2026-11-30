#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker is not installed or not in PATH. Install Docker Desktop first." >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "Error: Docker daemon is not running. Start Docker Desktop and try again." >&2
  exit 1
fi

if [ ! -f .env.local ] && [ -f .env.local.example ]; then
  cp .env.local.example .env.local
  echo "Created .env.local from .env.local.example"
fi

PROFILE_ARGS=()
if [ "${1:-}" = "--with-llm" ]; then
  PROFILE_ARGS+=(--profile llm)
fi

echo "Starting NEXUS local infrastructure..."
docker compose "${PROFILE_ARGS[@]}" up -d --wait

echo ""
echo "NEXUS local infrastructure is up:"
docker compose "${PROFILE_ARGS[@]}" ps
echo ""
echo "Service endpoints:"
echo "  PostgreSQL:   localhost:${POSTGRES_PORT:-5432} (dbs: nexus_relational, nexus_temporal)"
echo "  Temporal:     localhost:${TEMPORAL_PORT:-7233}"
echo "  Temporal UI:  http://localhost:${TEMPORAL_UI_PORT:-8080}"
echo "  Redis:        localhost:${REDIS_PORT:-6379}"
echo "  MongoDB:      mongodb://localhost:${MONGODB_PORT:-27017}/nexus"
if [ "${1:-}" = "--with-llm" ]; then
  echo "  Ollama:       http://localhost:${OLLAMA_PORT:-11434}"
fi
