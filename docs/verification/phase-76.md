# Phase 76: correlated approvals

New Temporal histories accept a decision only after the remediation plan exists and its organization, execution, plan ID and plan creation-version match. Decisions must include an approver, decision time and unexpired bounded TTL. The first accepted decision wins; later conflicting decisions do not overwrite it. The approvalContext query exposes the current binding for authenticated Temporal clients.

Plans requiring human approval now wait even if requireApproval was omitted. Workflow input approval flags are cleared for new histories. The validated approval ID and expiry travel to the execution activity, which checks expiry again before execution. Premature, expired, wrong-tenant and stale-plan signals cannot authorize remediation.

The API requires plan ID/version for workflow-linked approvals and sends scope, plan version and expiry from its stored approval record. The incident-correlated-approvals-v1 patch retains old signal behavior only for replay of prior workflow histories. Older pending approvals lacking expiry/version cannot authorize the updated execution activity; recreate an appropriately correlated approval instead of bypassing the gate.

Observed validation:

- 19 affected files, 121 tests passed, including API service, contracts, PostgreSQL journal, Temporal outcomes and live approval correlation.
- 18 focused correlation/workflow tests passed, including first-decision-wins, premature signals and forged input approval flags.
- Live Temporal received wrong-tenant, stale-version and expired signals without executing remediation, then accepted valid approval/rejection. Both histories replayed.
- Workspace build and scoped zero-warning lint passed before the final added regression file; repository commit hooks validate the complete staged change.

Signals remain protected by Temporal access controls; possession of correlated fields is not authentication. Rechecking current stored authorization immediately before each tool invocation is Phase 77. Durable retry of failed approval-signal delivery belongs to the outbox phase. No deployment or push performed.

VERDICT: PASS
