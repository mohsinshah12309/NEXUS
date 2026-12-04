CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"severity" text DEFAULT 'medium' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"fingerprint" text NOT NULL,
	"affected_services" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"auto_approve" boolean DEFAULT false NOT NULL,
	"execution_id" uuid,
	"workflow_version_id" uuid,
	"temporal_workflow_id" text,
	"temporal_run_id" text,
	"workflow_trigger_status" text DEFAULT 'not_requested' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_pg_incident_org_fingerprint_unique" ON "incidents" USING btree ("organization_id","fingerprint");--> statement-breakpoint
CREATE INDEX "idx_pg_incident_org_status" ON "incidents" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "idx_pg_incident_org_severity" ON "incidents" USING btree ("organization_id","severity");