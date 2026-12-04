# Starts the local global n8n instance at D:\n8n-global safely on Windows
# Sets task-runner, SQLite concurrency & local cookie flags so http://localhost:5678 works reliably.

param(
  [int]$Port = 5678,
  [string]$N8nHome = "D:\n8n-global"
)

$ErrorActionPreference = "Stop"

# Clear oversized NODE_OPTIONS from parent shells that can cause V8 zone allocation OOM on Windows
Remove-Item Env:\NODE_OPTIONS -ErrorAction SilentlyContinue

$env:N8N_PORT = "$Port"
$env:N8N_SECURE_COOKIE = "false"
$env:N8N_RUNNERS_ENABLED = "true"
$env:DB_SQLITE_POOL_SIZE = "1"
$env:N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS = "false"

$n8nCmd = Join-Path $N8nHome "n8n.cmd"
if (-not (Test-Path $n8nCmd)) {
  throw "n8n CLI executable not found at $n8nCmd"
}

Write-Host "Starting n8n on http://localhost:$Port using $n8nCmd ..."
& $n8nCmd start
