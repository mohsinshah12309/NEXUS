-- Phase 48: Canary Deployment Support
CREATE TABLE IF NOT EXISTS "canary_deployments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "agent_id" uuid NOT NULL REFERENCES "agents"("id") ON DELETE CASCADE,
  "baseline_version_number" integer NOT NULL,
  "canary_version_number" integer NOT NULL,
  "percentage" integer NOT NULL DEFAULT 10,
  "duration_minutes" integer NOT NULL DEFAULT 60,
  "success_criteria" jsonb NOT NULL,
  "baseline_metrics" jsonb NOT NULL,
  "canary_metrics" jsonb NOT NULL,
  "status" text NOT NULL DEFAULT 'active',
  "decision_reason" text,
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "ended_at" timestamp with time zone,
  "created_by" uuid NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_pg_canary_deployments_org_agent_status"
  ON "canary_deployments" ("organization_id", "agent_id", "status", "started_at");
