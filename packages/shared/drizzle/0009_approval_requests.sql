CREATE TABLE "approval_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"incident_id" uuid,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"risk_level" text NOT NULL,
	"proposed_by" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"context" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"escalated_at" timestamp with time zone,
	"escalated_to" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_comment" text,
	"decision_ip" text,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pg_approval_org_status" ON "approval_requests" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "idx_pg_approval_org_expires" ON "approval_requests" USING btree ("organization_id","expires_at");--> statement-breakpoint
CREATE INDEX "idx_pg_approval_execution" ON "approval_requests" USING btree ("execution_id");