# MCP runtime tools

The worker accepts MCP_TOOL_CONNECTIONS_JSON as an array of operator-managed mappings:

```json
[
  {
    "organizationId": "your-organization-id",
    "toolName": "read-logs",
    "remoteName": "logs",
    "endpoint": "https://your-mcp-server.example/mcp",
    "tokenEnv": "TENANT_MCP_TOKEN",
    "timeoutMs": 10000
  }
]
```

Set TENANT_MCP_TOKEN in the worker environment or secret store. Never place tokens in this JSON, source control, incident inputs or tool arguments. Each organization/tool pair must be unique. Existing agent grants and resource scopes still apply before transport execution. A mapping for one tenant cannot be reused by another tenant.

Connections use MCP Streamable HTTP with bearer authentication and an initialization handshake. HTTPS is mandatory in environment configuration. HTTP loopback is available only through an explicit constructor option for local test fixtures. Redirects are rejected. The complete operation shares a bounded deadline, discovers tools, validates local and remote input schemas, and requires structured output matching the local output contract. Sessions close after each invocation. Remote error text is not persisted.

Mutating tool failures are not automatically retried: a lost response may follow a completed external action. MCP forwards the stable call idempotency key as nexus/idempotencyKey metadata; the remote service must explicitly support that convention to deduplicate effects. It is not an exactly-once guarantee.

The existing NEXUS stdio MCP server remains a separate interface for desktop clients. This worker adapter connects to configured Streamable HTTP servers; it does not claim that the stdio server exposes an HTTP endpoint.
