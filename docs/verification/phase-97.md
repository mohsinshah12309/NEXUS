# Phase 97: Audit evidence exports

Added a settings:write-protected, no-store audit export endpoint. It exports up to 200 tenant-scoped records, redacts sensitive fields and IP addresses, includes a SHA-256 checksum, and persists the access event before returning. A capped export is explicitly marked incomplete. A checksum detects changed contents but is not a digital signature.

PostgreSQL statement triggers reject UPDATE, DELETE and TRUNCATE. Concurrent initialization uses a transaction advisory lock. Retention is indefinite until an operator-managed archive migration; no automatic deletion job is installed. Related cascading deletes are also blocked. Database owners can remove triggers, so this is not protection against a privileged database administrator or a compliance certification.

Verification: npm run build passed. Five tests across audit export, users and the opt-in real PostgreSQL integration passed. Checks covered tenant leakage, failed access logging, export limits and rejected database mutations. Scoped ESLint passed with zero warnings. No paid services, deployment or push.

VERDICT: PASS
