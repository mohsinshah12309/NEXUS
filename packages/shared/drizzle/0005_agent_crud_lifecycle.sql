ALTER TABLE "agents" ADD COLUMN "prompt" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agents" ADD COLUMN "evaluation_summary" jsonb DEFAULT '{}'::jsonb NOT NULL;