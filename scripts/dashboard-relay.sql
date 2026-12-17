CREATE SCHEMA IF NOT EXISTS nexus_private;
CREATE TABLE IF NOT EXISTS nexus_private.dashboard_jobs (
 id uuid PRIMARY KEY, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 approval_id uuid UNIQUE, finished_at timestamptz, outcome text
);
CREATE TABLE IF NOT EXISTS nexus_private.dashboard_worker (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), seen_at timestamptz NOT NULL
);
REVOKE ALL ON nexus_private.dashboard_jobs, nexus_private.dashboard_worker FROM PUBLIC;
ALTER TABLE nexus_private.dashboard_jobs ADD COLUMN IF NOT EXISTS restored_at timestamptz;
