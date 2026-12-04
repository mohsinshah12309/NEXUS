CREATE TABLE "budget_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"agent_id" uuid,
	"scope_key" text NOT NULL,
	"monthly_limit_usd" numeric(12, 4) NOT NULL,
	"alert_threshold_pct" integer DEFAULT 80 NOT NULL,
	"hard_limit_pct" integer DEFAULT 100 NOT NULL,
	"carry_over" boolean DEFAULT false NOT NULL,
	"carried_over_balance_usd" numeric(12, 4) DEFAULT '0' NOT NULL,
	"reset_day_of_month" integer DEFAULT 1 NOT NULL,
	"last_alert_sent_period" text,
	"webhook_url" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "budget_limits" ADD CONSTRAINT "budget_limits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_limits" ADD CONSTRAINT "budget_limits_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_pg_budget_org_scope_unique" ON "budget_limits" USING btree ("organization_id","scope_key");--> statement-breakpoint
CREATE INDEX "idx_pg_budget_org_agent" ON "budget_limits" USING btree ("organization_id","agent_id");