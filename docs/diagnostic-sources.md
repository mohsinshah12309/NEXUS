# Operational diagnostic sources

The production worker no longer uses built-in dry-run responses. Configure read-logs and read-deployments through DIAGNOSTIC_SOURCES_JSON, or map them to an MCP server. Missing adapters (including mutating tools) return TOOL_NOT_CONFIGURED. Unit tests may explicitly inject the dry-run registry.

```json
[
  {
    "organizationId": "your-org-id",
    "service": "checkout-api",
    "toolName": "read-logs",
    "sourceId": "checkout-logs",
    "endpoint": "https://telemetry.example/checkout/logs",
    "tokenEnv": "CHECKOUT_DIAGNOSTIC_TOKEN"
  },
  {
    "organizationId": "your-org-id",
    "service": "checkout-api",
    "toolName": "read-deployments",
    "sourceId": "checkout-releases",
    "endpoint": "https://telemetry.example/checkout/deployments",
    "tokenEnv": "CHECKOUT_DIAGNOSTIC_TOKEN"
  }
]
```

These are authenticated read-only JSON source endpoints, not a claim of native compatibility with every vendor API. The log endpoint returns `{service, entries:[{timestamp,level,message}], count}`. The deployment endpoint returns `{service, activeRevision, deployments:[{revision,status,deployedAt}]}`. Timestamps use ISO date-time format. Vendor-specific sources must expose these contracts through a read-only adapter. Do not put credentials in endpoint URLs or commit tokens.

The operator controls the exact tenant/service/endpoint mapping. Callers can provide only schema-approved filters (log level/limit or deployment environment); they cannot change the URL. Requests require HTTPS, reject redirects and time out after five seconds. Bodies are bounded to one megabyte, checked against the existing tool output schema and rejected if the service differs. The returned evidence includes an operator-selected source ID, observation timestamp and SHA-256 digest, which are retained with agent tool outputs. Credentials and remote error bodies are not included.

The Phase 77 authorization gate checks current agent and resource grants before either HTTP or MCP adapters run. MCP mappings take precedence for an explicitly mapped tool. A tenant without that mapping cannot fall through to another tenant's source. Source configuration is empty by default; no external provider or production deployment was exercised in local tests.
