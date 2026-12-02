CREATE TABLE "model_routes" (
	"alias" text NOT NULL,
	"provider_id" text NOT NULL,
	"provider_model" text NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_routes_alias_provider_id_pk" PRIMARY KEY("alias","provider_id")
);
--> statement-breakpoint
INSERT INTO "model_routes" ("alias", "provider_id", "provider_model", "priority", "enabled")
SELECT "id", "provider_id", "provider_model", 100, true FROM "models";--> statement-breakpoint
ALTER TABLE "models" DROP CONSTRAINT "models_provider_id_providers_id_fk";
--> statement-breakpoint
DROP INDEX "models_provider_idx";--> statement-breakpoint
ALTER TABLE "model_routes" ADD CONSTRAINT "model_routes_alias_models_id_fk" FOREIGN KEY ("alias") REFERENCES "public"."models"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_routes" ADD CONSTRAINT "model_routes_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "model_routes_provider_idx" ON "model_routes" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "model_routes_alias_priority_idx" ON "model_routes" USING btree ("alias","priority");--> statement-breakpoint
ALTER TABLE "models" DROP COLUMN "provider_id";--> statement-breakpoint
ALTER TABLE "models" DROP COLUMN "provider_model";