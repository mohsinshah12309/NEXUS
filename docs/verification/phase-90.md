# Phase 90: encrypted mounted secret storage

Implemented AES-256-GCM envelope encryption with a random data key per value, independently randomized wrapping/payload nonces, authenticated context and key version, and versioned operator-managed 256-bit master keys. The encrypted runtime provider reads ciphertext files and resolves keys from NEXUS_ENCRYPTION_KEYS_JSON. File path is the authenticated context: copying ciphertext to a different locator fails. Rotation decrypts with the retained old key and re-encrypts under the active key; retired keys fail closed. Working key buffers are cleared after use.

Configuration: provider=encrypted in NEXUS_SECRET_BINDINGS_JSON; key configuration contains activeKeyId and keys mapping version names to 64 hex characters. Use encryptSecret(value, absoluteLocator, keyring) to prepare the JSON file and rotateSecret for rotation. Keep master keys separate from ciphertext and backups. No paid KMS or cloud vault is required.

Verification: workspace build passed; 24 encryption/provider/adapter tests passed; scoped lint passed with zero warnings. Tests exercised tampering, incorrect context, unavailable/retired keys, randomized ciphertext, key rotation and actual runtime provider resolution.

Scope: encrypted mounted secrets. This does not claim encryption of every database field, existing checkpoints or whole disks. Existing env/file providers remain explicit alternatives. Local key management is not hardware-backed KMS; protect host access. No deployment or push.

VERDICT: PASS
