# Phase 94: container tool isolation

Added SANDBOX_TOOLS_JSON mappings (organizationId, toolName, image, command, timeoutMs) inside production worker authorization and idempotency boundaries. Images require immutable SHA-256 digests and must already exist locally. Operator-configured commands receive model input only through stdin.

Containers use UID/GID 65532, read-only roots, no network, dropped capabilities, no-new-privileges, one CPU, 128 MiB RAM/no extra swap, 32 PIDs, bounded descriptors and noexec/nosuid tmpfs. No host mounts, sockets, ports or secrets are passed. Input/output sizes and deadlines are bounded; generated containers are removed after success/failure. Output must match its tool schema.

Verification: build passed; sandbox unit and incident evaluation tests passed. Real local Docker tests verified non-root execution, blocked root-filesystem writes, zero effective capabilities, timeout termination and no leftover containers. Corrected malformed JSON in the initial test fixture and reran successfully. Scoped lint passed with zero warnings.

Only explicitly mapped tools use container isolation. A trusted Docker daemon is required; containers are not a VM boundary against kernel exploits. No image pull, paid service, deployment or push.

VERDICT: PASS
