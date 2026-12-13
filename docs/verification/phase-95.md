# Phase 95: remote tool network egress

Remote MCP and diagnostic HTTP adapters now use an origin allowlist derived from operator tool configuration. HTTPS requests resolve DNS once, reject any private/reserved answer, and pin the connection to the checked address while retaining hostname/certificate verification. Redirects, credentials in URLs, unapproved origins and caller Host overrides are rejected/removed. Responses are bounded and requests have deadlines. IPv6 policy is deliberately conservative. Local HTTP remains available only through existing explicit test-constructor options.

Container tools retain network=none and cannot bypass this by changing DNS or redirect targets. The configured tool origin must be public for remote adapters. Local Ollama, database clients and unrelated notification transports are separate trust paths; this phase does not claim host-wide firewall enforcement.

Verification: workspace build passed; 34 egress-policy and adapter tests passed; three transport tests passed, verifying address pinning, certificate checks, Host-header handling, no redirect follow and no socket opening for private DNS. Scoped lint passed. No external network service, deployment, paid provider or push was needed.

VERDICT: PASS
