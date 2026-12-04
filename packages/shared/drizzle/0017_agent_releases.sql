CREATE TABLE "agent_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"from_status" text NOT NULL,
	"to_status" text NOT NULL,
	"version_number" integer NOT NULL,
	"previous_version_number" integer,
	"canary_percentage" integer DEFAULT 0 NOT NULL,
	"canary_duration_minutes" integer DEFAULT 60 NOT NULL,
	"release_notes" jsonb NOT NULL,
	"reason" text NOT NULL,
	"promoted_by" uuid NOT NULL,
	"approved_by" uuid,
	"is_rollback" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_releases" ADD CONSTRAINT "agent_releases_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_releases" ADD CONSTRAINT "agent_releases_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pg_agent_releases_org_agent" ON "agent_releases" USING btree ("organization_id","agent_id","created_at");