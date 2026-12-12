# Phase 89: runtime credential leases

Added the lease provider for operator-managed mounted JSON documents containing version, value, expiresAt (Unix milliseconds), and revoked. It re-reads on every tool invocation, rejects revoked leases and credentials within five seconds of expiry, and fails closed on missing/malformed replacement files. Renewal and rotation are accepted without restarting workers. Use atomic file replacement by the credential issuer; no cloud vault subscription is required.

The issuing system remains responsible for renewing or replacing the upstream credential. NEXUS does not extend expired credentials itself, revoke already-sent requests, or claim automatic renewal against an unconfigured remote vault.

Verification: workspace build passed; 21 provider and actual adapter regression tests passed; scoped ESLint passed with zero warnings. Local tests exercised expiry, renewal, credential replacement, revocation and malformed replacement.

VERDICT: PASS
