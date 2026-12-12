# Phase 83: real deterministic runtime CI gate

The evaluation CLI now runs actual triage, investigation, RCA, planning, execution, runtime authorization, checkpoint and recovery activity code against the Phase 82 contracts. Its deterministic provider receives only scenario data and requires diagnostic evidence to appear in agent prompts. The scorer receives expected answers separately. All 12 scenarios must pass classification, quotation grounding, required/forbidden tools, policy and recovery checks. The offline job needs no provider keys or hosted services and uploads result JSON, Markdown and the dataset digest.

Removed automatic answer-copying success from the legacy evaluator defaults as well. Missing recorded output or an unconfigured executor now fails evaluation. Scoring-only tests explicitly inject their synthetic observations. The existing API evaluation route therefore reports failures until an executor is explicitly supplied; it no longer presents fabricated baseline accuracy.

The new pipeline exposed and fixed a real defect: triage and investigation supplied an unsupported limit field to the strict read-deployments contract, preventing evidence collection.

Observed verification:

- 130 tests passed across 21 worker, agent-runtime and evaluation files after the diagnostic fix.
- 37 targeted tests across 13 files passed after removing legacy fabricated passes, including API evaluation and rollout regression coverage.
- Actual CLI: 12/12 contracts passed with zero network requests in the pipeline test.
- Deliberately changing an expected cause produced 11/12 and CLI exit code 1; the unchanged dataset returned 12/12 and exit code 0.
- Workspace build passed; scoped lint and commit hooks check final files.

This gate measures deterministic runtime contracts using a fixture model. It is not a claim of live-model reasoning accuracy, external tool reliability or cloud deployment. The updated live API evaluation expectation was not exercised against production infrastructure. No deployment or push.

VERDICT: PASS
