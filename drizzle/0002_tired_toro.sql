ALTER TABLE "profiles" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "avatar_color" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "level" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_name_check" CHECK ("profiles"."name" is null or char_length("profiles"."name") between 1 and 50);--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_level_check" CHECK ("profiles"."level" >= 1);--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_avatar_color_check" CHECK ("profiles"."avatar_color" is null or "profiles"."avatar_color" in ('cyan', 'magenta', 'lime', 'amber', 'crimson', 'violet', 'acid', 'mono'));