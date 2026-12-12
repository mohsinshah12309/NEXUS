# Phase 91: verified service TLS

PostgreSQL TLS now verifies certificates and hostnames. Parsed URI TLS switches are removed before node-postgres receives the connection string, preventing sslmode/libpq options from replacing the verified TLS object. Custom trust uses PG_SSL_CA_PEM. Remote production PostgreSQL requires TLS; local development remains supported.

Temporal API, namespace setup and worker connections share TLS/mTLS configuration: TEMPORAL_TLS=true, optional TEMPORAL_TLS_CA_PEM and paired TEMPORAL_TLS_CERT_PEM/TEMPORAL_TLS_KEY_PEM. Partial/conflicting configurations fail closed. Remote production Temporal requires TLS. The server must independently validate client certificates when mTLS is configured.

Redis supports rediss:// with certificate/hostname verification and waits for secureConnect before sending authentication. Custom CA: REDIS_TLS_CA_PEM. Remote production Redis requires rediss://. MongoDB configuration rejects certificate/hostname-verification bypass options. HTTPS tool adapters already pin configured endpoints and reject redirects.

Verification: build passed; 47 affected shared/database/worker/API tests passed. Four focused TLS checks passed, including a real local certificate handshake accepting a trusted localhost certificate and rejecting an unknown root and wrong hostname, plus actual Redis TLS traffic. Scoped lint passed with zero warnings. Generated certificates are temporary test fixtures. No cloud certificates, external databases, or production mTLS server were deployed or tested. Operators still configure server-side trust and database authentication. No paid services or push.

VERDICT: PASS
