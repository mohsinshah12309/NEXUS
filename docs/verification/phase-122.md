# Phase 122: isolated restore drills

The restore tool authenticates the entire encrypted archive before starting pg_restore. It creates a uniquely named disposable database, restores with exit-on-error, verifies application tables and optional data checks, reports snapshot age and restore duration, and drops only its validated generated target. Invalid archive content also cleans up its temporary database. The CLI never selects an existing production database.

Validation: build, scoped zero-warning lint and three backup/restore tests passed. A real local drill restored an application sentinel and both Temporal persistence databases. Measured restore durations were 1,044 ms (one application fixture table), 1,637 ms (36 Temporal persistence tables), and 1,310 ms (three visibility tables). Backup ages at verification were 1,414 ms, 2,065 ms and 1,663 ms respectively. The invalid-dump test failed safely, and no generated restore databases remained.

These measurements cover this local fixture and existing local Temporal data, not a loaded production application. Backup age is an observed data-age bound, not a guaranteed RPO; database restore duration excludes application/cluster startup and is not end-to-end RTO. A full Temporal cluster boot against restored persistence remains unverified. No cloud deployment or paid service was used.

VERDICT: PASS
