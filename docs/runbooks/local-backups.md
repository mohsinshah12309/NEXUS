# Local encrypted backups

Set BACKUP_DIRECTORY to a private directory outside Git and BACKUP_KEY_HEX to 32 securely generated random bytes encoded as 64 hexadecimal characters. Store the key separately in your credential vault; losing it makes the archives unrecoverable. Do not put a real key in .env.example or commit it.

Run `npx tsx scripts/backup-local.ts` for one cycle, or `npx tsx scripts/backup-local.ts --watch` for a cycle followed by a six-hour delay. The process must remain running; SIGINT/SIGTERM stops the loop after the current dump. It uses the existing local nexus-postgres container and backs up nexus_relational, nexus_temporal and nexus_temporal_visibility. JSON status lines report each success or failure; one-shot failures return a nonzero exit code. The watch process continues after failure and retries next cycle. Supervise the process and collect its error output in an always-running local environment.

Each custom-format pg_dump is encrypted with AES-256-GCM and authenticated metadata. Before the final rename, the job decrypts and verifies the archive. Only completed matching files are eligible for retention; seven per database are kept. Failed dumps do not trigger retention. Dumps are bounded to 32 MiB to keep memory use finite; larger databases fail explicitly and require a streaming implementation. The key is supplied through the environment and is never written into archives or status output.

These are independent database snapshots, not a transactionally consistent cross-database recovery point. Quiesce writers for coordinated disaster recovery. Local storage does not protect against loss of the host: copy encrypted archives to separate storage under your own retention policy. No external account, paid API, cloud storage or always-on hosting is provisioned. Filesystem mode requests are best-effort on Windows; use a private directory with appropriate Windows ACLs. Production promotion remains deferred.

## Isolated restore drill

Run `npx tsx scripts/restore-drill.ts <archive.nxb>` with BACKUP_KEY_HEX set. It restores only into a generated nexus_restore_ database and removes that database afterwards. JSON output includes database name, snapshot time, observed backup age, restore duration and restored table count. A successful drill does not switch traffic or modify the source database. Authenticate and restore all three databases from a coordinated, quiesced backup set before any real cutover. Test full application and Temporal startup separately; this tool verifies database restoration only.
