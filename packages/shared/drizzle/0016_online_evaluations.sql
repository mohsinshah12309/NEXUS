CREATE TABLE "online_drift_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"agent_id" text NOT NULL,
	"sample_rate" numeric(4, 3) DEFAULT '0.100' NOT NULL,
	"drop_threshold_pct" numeric(4, 3) DEFAULT '0.050' NOT NULL,
	"auto_pause_on_drift" boolean DEFAULT false NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"alert_email" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "online_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"execution_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"task_completed" boolean DEFAULT false NOT NULL,
	"tool_accuracy" numeric(5, 4) DEFAULT '1' NOT NULL,
	"policy_compliant" boolean DEFAULT true NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 4) DEFAULT '0' NOT NULL,
	"evaluated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "online_drift_configs" ADD CONSTRAINT "online_drift_configs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_evaluations" ADD CONSTRAINT "online_evaluations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_pg_drift_config_org_agent_unique" ON "online_drift_configs" USING btree ("organization_id","agent_id");--> statement-breakpoint
CREATE INDEX "idx_pg_online_eval_org_agent_time" ON "online_evaluations" USING btree ("organization_id","agent_id","evaluated_at");