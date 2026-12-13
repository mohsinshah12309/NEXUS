# Phase 105: Context window budgeting

Added explicit evidence items with stable source IDs and priorities. Budgeting reserves output tokens, keeps mandatory task/system instructions intact, sorts evidence deterministically, and truncates only evidence bodies while preserving complete untrusted-data envelopes and Unicode code points. Embedded tag delimiters are escaped. Oversized mandatory instructions fail instead of being silently removed. Evidence count, item size, metadata and total context are bounded.

Triage and investigation now pass their real tool observations through this path; successful and recent investigation evidence receives higher priority. Other agent prompts remain mandatory and fail when oversized. Provider adapters and the shared invocation boundary enforce the context limit. The default ceiling is 5000 estimated total tokens, with at most 4000 input and 1000 output. A smaller contextWindowTokens can be requested. Estimates retain the existing character-based estimator, so this is not exact model-specific tokenization.

Verification: workspace build, 26 tests across eight gateway/agent files, and scoped zero-warning ESLint passed. Tests cover output reservation, stable instruction preservation, evidence order, bounded truncation, hostile closing tags and actual provider input without duplicate evidence. No deployment or push.

VERDICT: PASS
