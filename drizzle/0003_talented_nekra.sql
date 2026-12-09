ALTER TABLE "matches" ADD COLUMN "fuel" numeric DEFAULT '0' NOT NULL;--> statement-breakpoint
CREATE INDEX "matches_user_id_idx" ON "matches" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "matches_created_at_idx" ON "matches" USING btree ("created_at");