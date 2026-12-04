-- Phase 54: Failure Lab Chaos Experiments
CREATE TABLE IF NOT EXISTS "chaos_experiments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "target_agent_id" text NOT NULL,
  "scenario" text NOT NULL,
  "environment" text NOT NULL DEFAULT 'staging',
  "probability" numeric(4, 3) NOT NULL DEFAULT '0.250',
  "duration_seconds" integer NOT NULL DEFAULT 30,
  "injected_count" integer NOT NULL DEFAULT 0,
  "handled_count" integer NOT NULL DEFAULT 0,
  "recovery_time_ms" integer NOT NULL DEFAULT 0,
  "resilience_score_pct" numeric(5, 2) NOT NULL DEFAULT '100',
  "system_response" text NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pg_chaos_experiments_org_time"
  ON "chaos_experiments" ("organization_id", "created_at");
