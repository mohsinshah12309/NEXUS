CREATE TABLE "dead_letter_queue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"agent_id" text,
	"tool_id" text,
	"error_type" text DEFAULT 'max_retries_exhausted' NOT NULL,
	"failure_reason" text NOT NULL,
	"failed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"max_retries" integer DEFAULT 5 NOT NULL,
	"resolution_status" text DEFAULT 'pending' NOT NULL,
	"escalated_to" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution_notes" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dead_letter_queue" ADD CONSTRAINT "dead_letter_queue_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dead_letter_queue" ADD CONSTRAINT "dead_letter_queue_execution_id_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_pg_dlq_org_execution_unique" ON "dead_letter_queue" USING btree ("organization_id","execution_id");--> statement-breakpoint
CREATE INDEX "idx_pg_dlq_org_status" ON "dead_letter_queue" USING btree ("organization_id","resolution_status");--> statement-breakpoint
CREATE INDEX "idx_pg_dlq_org_failed" ON "dead_letter_queue" USING btree ("organization_id","failed_at");