CREATE TABLE "evaluation_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"case_key" text NOT NULL,
	"workflow_id" text NOT NULL,
	"dataset_version" text DEFAULT 'v1.0' NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"input" jsonb NOT NULL,
	"expected_output" jsonb NOT NULL,
	"expected_tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"risk_level" text DEFAULT 'low' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"policy_expectation" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evaluation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"agent_version_id" text NOT NULL,
	"evaluator_mode" text DEFAULT 'fuzzy_match' NOT NULL,
	"status" text DEFAULT 'completed' NOT NULL,
	"case_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pass_rate" numeric(5, 4) DEFAULT '0' NOT NULL,
	"previous_run_id" uuid,
	"regression_delta" numeric(6, 4),
	"total_duration_ms" integer DEFAULT 0 NOT NULL,
	"total_cost_usd" numeric(12, 4) DEFAULT '0' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"created_by" uuid
);
--> statement-breakpoint
ALTER TABLE "evaluation_cases" ADD CONSTRAINT "evaluation_cases_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_runs" ADD CONSTRAINT "evaluation_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_pg_eval_cases_org_key_unique" ON "evaluation_cases" USING btree ("organization_id","case_key","dataset_version");--> statement-breakpoint
CREATE INDEX "idx_pg_eval_cases_org_category" ON "evaluation_cases" USING btree ("organization_id","category");--> statement-breakpoint
CREATE INDEX "idx_pg_eval_runs_org_version" ON "evaluation_runs" USING btree ("organization_id","agent_version_id");--> statement-breakpoint
CREATE INDEX "idx_pg_eval_runs_org_started" ON "evaluation_runs" USING btree ("organization_id","started_at");