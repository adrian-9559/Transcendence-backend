-- Baseline del esquema de `public`.
--
-- Es idempotente a propósito: la base de datos de producción ya existe
-- (la creó el antiguo `schema-sync`), así que esta migración se aplica
-- encima sin tocar nada. `CREATE TABLE IF NOT EXISTS` no hace nada si
-- la tabla ya está; las políticas se reponen con `DROP POLICY IF
-- EXISTS` + `CREATE POLICY`.
--
-- El orden importa: primero todas las tablas (las políticas de
-- `groups` y `messages` consultan `group_members` en un `EXISTS`, y
-- una política no puede referenciar una tabla que aún no existe), y
-- después todas las políticas.
--
-- Las claves ajenas a `auth.users` viven aquí y no en
-- `src/database/schema.ts`: `auth` es un schema del proveedor y
-- Drizzle no debe intentar gestionarlo (ver el esquema).
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"theme" text,
	"avatar_shape" text,
	"avatar_eyes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profiles_theme_check" CHECK ("profiles"."theme" is null or "profiles"."theme" in ('cyan', 'magenta', 'lime', 'amber', 'crimson', 'violet', 'acid', 'mono')),
	CONSTRAINT "profiles_avatar_shape_check" CHECK ("profiles"."avatar_shape" is null or "profiles"."avatar_shape" in ('Circle', 'Cube', 'Pill', 'Hexagon', 'Hex flat', 'Star', 'Heart', 'Flower', 'Sun', 'Diamond', 'Egg', 'Ghost')),
	CONSTRAINT "profiles_avatar_eyes_check" CHECK ("profiles"."avatar_eyes" is null or "profiles"."avatar_eyes" in ('Slant', 'Dots', 'Squares', 'Almonds', 'Rings', 'Hearts', 'Sparkles', 'Stars', 'Diamonds')),
	CONSTRAINT "profiles_check" CHECK (("profiles"."avatar_shape" is null) = ("profiles"."avatar_eyes" is null)),
	CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "friendships" (
	"requester_id" uuid NOT NULL,
	"addressee_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "friendships_pkey" PRIMARY KEY("requester_id","addressee_id"),
	CONSTRAINT "friendships_status_check" CHECK ("friendships"."status" in ('pending', 'accepted')),
	CONSTRAINT "friendships_check" CHECK ("friendships"."requester_id" <> "friendships"."addressee_id"),
	CONSTRAINT "friendships_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "auth"."users"("id") ON DELETE cascade,
	CONSTRAINT "friendships_addressee_id_fkey" FOREIGN KEY ("addressee_id") REFERENCES "auth"."users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "groups_name_check" CHECK (char_length("groups"."name") between 1 and 50),
	CONSTRAINT "groups_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "group_members" (
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_members_pkey" PRIMARY KEY("group_id","user_id"),
	CONSTRAINT "group_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade,
	CONSTRAINT "group_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sender_id" uuid NOT NULL,
	"recipient_id" uuid,
	"group_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_body_check" CHECK (char_length("messages"."body") between 1 and 1000),
	CONSTRAINT "messages_check" CHECK ("messages"."sender_id" <> "messages"."recipient_id"),
	CONSTRAINT "messages_destination_check" CHECK (("messages"."recipient_id" is null) <> ("messages"."group_id" is null)),
	CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "auth"."users"("id") ON DELETE cascade,
	CONSTRAINT "messages_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "auth"."users"("id") ON DELETE cascade,
	CONSTRAINT "messages_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_conversation_idx" ON "messages" USING btree (least("sender_id", "recipient_id"),greatest("sender_id", "recipient_id"),"created_at" desc);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_group_idx" ON "messages" USING btree ("group_id","created_at" desc);
--> statement-breakpoint
ALTER TABLE "profiles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "profiles_select_own" ON "profiles";
--> statement-breakpoint
CREATE POLICY "profiles_select_own" ON "profiles" FOR SELECT USING (auth.uid() = user_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "profiles_insert_own" ON "profiles";
--> statement-breakpoint
CREATE POLICY "profiles_insert_own" ON "profiles" FOR INSERT WITH CHECK (auth.uid() = user_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "profiles_update_own" ON "profiles";
--> statement-breakpoint
CREATE POLICY "profiles_update_own" ON "profiles" FOR UPDATE USING (auth.uid() = user_id);
--> statement-breakpoint
ALTER TABLE "friendships" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "friendships_select_involved" ON "friendships";
--> statement-breakpoint
CREATE POLICY "friendships_select_involved" ON "friendships" FOR SELECT USING (auth.uid() = requester_id OR auth.uid() = addressee_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "friendships_insert_requester" ON "friendships";
--> statement-breakpoint
CREATE POLICY "friendships_insert_requester" ON "friendships" FOR INSERT WITH CHECK (auth.uid() = requester_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "friendships_update_addressee" ON "friendships";
--> statement-breakpoint
CREATE POLICY "friendships_update_addressee" ON "friendships" FOR UPDATE USING (auth.uid() = addressee_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "friendships_delete_involved" ON "friendships";
--> statement-breakpoint
CREATE POLICY "friendships_delete_involved" ON "friendships" FOR DELETE USING (auth.uid() = requester_id OR auth.uid() = addressee_id);
--> statement-breakpoint
ALTER TABLE "groups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "groups_select_member" ON "groups";
--> statement-breakpoint
CREATE POLICY "groups_select_member" ON "groups" FOR SELECT USING (auth.uid() = created_by OR EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = groups.id AND m.user_id = auth.uid()));
--> statement-breakpoint
DROP POLICY IF EXISTS "groups_insert_creator" ON "groups";
--> statement-breakpoint
CREATE POLICY "groups_insert_creator" ON "groups" FOR INSERT WITH CHECK (auth.uid() = created_by);
--> statement-breakpoint
DROP POLICY IF EXISTS "groups_delete_creator" ON "groups";
--> statement-breakpoint
CREATE POLICY "groups_delete_creator" ON "groups" FOR DELETE USING (auth.uid() = created_by);
--> statement-breakpoint
ALTER TABLE "group_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "group_members_select_member" ON "group_members";
--> statement-breakpoint
CREATE POLICY "group_members_select_member" ON "group_members" FOR SELECT USING (auth.uid() = user_id);
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "messages_select_involved" ON "messages";
--> statement-breakpoint
CREATE POLICY "messages_select_involved" ON "messages" FOR SELECT USING (auth.uid() = sender_id OR auth.uid() = recipient_id OR (group_id IS NOT NULL AND EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = messages.group_id AND m.user_id = auth.uid())));
--> statement-breakpoint
DROP POLICY IF EXISTS "messages_insert_sender" ON "messages";
--> statement-breakpoint
CREATE POLICY "messages_insert_sender" ON "messages" FOR INSERT WITH CHECK (auth.uid() = sender_id AND (group_id IS NULL OR EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = messages.group_id AND m.user_id = auth.uid())));
