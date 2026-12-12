# Phase 78: authenticated MCP transport

Implemented tenant-specific MCP Streamable HTTP mappings in the actual worker registry, inside the Phase 77 authorization boundary. Clients initialize capabilities, discover the configured remote tool, validate input against local and remote schemas, require validated structured output, reject redirects, apply a whole-operation deadline and close connections. Missing configuration/token and mismatched tenant mappings fail closed. Tokens are resolved from operator-selected environment references and remote errors are replaced with stable codes.

Verification: 30 tests across MCP, runtime authorization and worker integration passed. MCP tests communicate with an actual local SDK HTTP server and cover successful structured evidence, rejected credentials, invalid input/output, missing remote tools, deadlines, remote errors, redirects, HTTPS enforcement and tenant isolation. All 84 worker tests also passed. Type checking and scoped zero-warning ESLint passed; commit hooks validate staged files.

See docs/mcp-runtime.md for configuration and the distinction from the existing stdio MCP server. No external credentials, production services, deployment or push were used.

VERDICT: PASS
