CREATE TABLE "cost_models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"model_name" text NOT NULL,
	"provider" text DEFAULT 'custom' NOT NULL,
	"input_cost_per_1k_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"output_cost_per_1k_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"request_cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"is_local" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cost_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"agent_id" uuid,
	"model_name" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"llm_cost_usd" numeric(12, 4) DEFAULT '0' NOT NULL,
	"tool_cost_usd" numeric(12, 4) DEFAULT '0' NOT NULL,
	"infrastructure_cost_usd" numeric(12, 4) DEFAULT '0' NOT NULL,
	"total_cost_usd" numeric(12, 4) DEFAULT '0' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cost_models" ADD CONSTRAINT "cost_models_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_records" ADD CONSTRAINT "cost_records_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_records" ADD CONSTRAINT "cost_records_execution_id_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_records" ADD CONSTRAINT "cost_records_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_pg_cost_model_org_name_unique" ON "cost_models" USING btree ("organization_id","model_name");--> statement-breakpoint
CREATE INDEX "idx_pg_cost_records_org_exec" ON "cost_records" USING btree ("organization_id","execution_id");--> statement-breakpoint
CREATE INDEX "idx_pg_cost_records_org_recorded" ON "cost_records" USING btree ("organization_id","recorded_at");