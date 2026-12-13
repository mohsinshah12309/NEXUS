# Phase 107: Reviewed human feedback to regression fixtures

Added tenant-scoped /evaluations/feedback submission/listing (agents:write), independent review and fixture export (settings:write). Submissions reference an existing non-deleted execution in the same tenant and contain a schema-validated, redacted incident correction. Review is a single pending-to-approved/rejected transition; the submitter cannot approve their own record, and an existing decision cannot be overwritten.

Only approved records are exported with source execution, author/reviewer IDs and canonical correction checksums. Exports above 1000 records fail rather than silently dropping cases. The CI runner reads docs/evaluations/reviewed-feedback.json by default or --feedback PATH and merges verified review envelopes with the baseline dataset before running the actual incident contract gate. The checked-in envelope starts empty; operators export, inspect and commit approved fixtures. A checksum and reviewer metadata do not cryptographically authenticate an edited file, so repository review remains required. No automatic model training or posting is performed.

Verification: workspace build, zero-warning scoped lint and six tests passed. The real PostgreSQL test covered foreign executions, self-review, immutable review outcomes, rejected/pending exclusion and tenant exports. It exported an approved fixture and ran the real gate: 13/13 baseline-plus-feedback scenarios passed. No deployment or push.

VERDICT: PASS
