# Phase 75: validated incident handoffs

Triage, investigation, root-cause analysis and remediation artifacts are checked against runtime schemas and the current organization, execution and incident identifiers before use, after production and when replayed from checkpoints. Cached RCA inputs and remediation plans receive the same scope checks.

New workflow histories run triage before investigation. The investigation receives triage severity and suggested tools intersected with its existing permissions; triage cannot expand the affected-service set. A human_triage decision returns needs_human_triage before investigation or remediation. The incident-scoped-handoffs-v1 Temporal patch preserves the old scheduling branch when replaying older histories.

Validation:

- Affected suite: 14 files, 71 tests passed, including local PostgreSQL and Temporal execution/replay.
- Cross-tenant, cross-execution and cross-incident artifacts are rejected before the next agent runs.
- Producer scope mismatches, inconsistent triage routing and invalid structured results are rejected.
- Existing agent pipeline tests run the actual agent classes with deterministic model responses.
- Full workspace build passed. Two pre-existing missing-return-type lint warnings in touched worker fixtures were corrected before commit.

No claim is made that dry-run built-in tools are production integrations. Deployment and live provider/operational tool validation remain separate phases.

VERDICT: PASS
