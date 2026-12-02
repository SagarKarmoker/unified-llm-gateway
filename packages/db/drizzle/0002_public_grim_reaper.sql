CREATE TABLE "models" (
	"id" text PRIMARY KEY NOT NULL,
	"provider_id" text NOT NULL,
	"provider_model" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"context_window" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing_rules" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"margin_bps" integer DEFAULT 1000 NOT NULL,
	"cost_prompt_micro_per_1k" numeric(20, 0) DEFAULT '0' NOT NULL,
	"cost_completion_micro_per_1k" numeric(20, 0) DEFAULT '0' NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	CONSTRAINT "pricing_rules_margin_valid" CHECK ("pricing_rules"."margin_bps" >= 0)
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"adapter" text NOT NULL,
	"base_url" text,
	"credentials_env" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "models_provider_idx" ON "models" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "pricing_rules_model_effective_idx" ON "pricing_rules" USING btree ("model_id","effective_from");--> statement-breakpoint
CREATE INDEX "providers_enabled_priority_idx" ON "providers" USING btree ("enabled","priority");