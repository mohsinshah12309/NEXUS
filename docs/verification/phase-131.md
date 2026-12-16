# Phase 131 — index tenant alerts and paginate by stable cursor

Local Vitest alert-pages and alerts.integration passed. On 10,000 tied rows the first-page EXPLAIN ANALYZE showed cost 9.50 and 0.186 ms with the index versus 661.46 and 11.777 ms without. Single run, indexed first. Use limit 1–100 and the last returned UUID as before. Unknown or foreign cursors yield empty pages. The cursor row must still exist.

Local verification only. Supabase and hosted deployment remain unverified.
