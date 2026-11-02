-- Logros y partidas: catálogo en la base de datos (una sola fuente
-- para los umbrales) + progreso por piloto + registro de partidas.
--
-- Idempotente a propósito, como la baseline: `CREATE TABLE IF NOT
-- EXISTS`, constraints con guarda (`DO ... IF NOT EXISTS`), políticas
-- con `DROP POLICY IF EXISTS` + `CREATE POLICY` y semilla con
-- `ON CONFLICT DO NOTHING`. Una aplicación a medias se puede repetir
-- sin romper nada.
CREATE TABLE IF NOT EXISTS "achievement_progress" (
	"user_id" uuid NOT NULL,
	"code" text NOT NULL,
	"value" numeric DEFAULT '0' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "achievement_progress_pkey" PRIMARY KEY("user_id","code")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "achievements" (
	"code" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"tiers" jsonb NOT NULL,
	"unit" text DEFAULT '' NOT NULL,
	"scope" text NOT NULL,
	"mode" text,
	"metric" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "achievements_scope_check" CHECK ("achievements"."scope" in ('global', 'match')),
	CONSTRAINT "achievements_mode_check" CHECK ("achievements"."mode" is null or "achievements"."mode" in ('landing', 'race')),
	CONSTRAINT "achievements_global_mode_check" CHECK ("achievements"."scope" <> 'global' or "achievements"."mode" is null)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"score" numeric DEFAULT '0' NOT NULL,
	"max_speed" numeric DEFAULT '0' NOT NULL,
	"avg_speed" numeric DEFAULT '0' NOT NULL,
	"distance" numeric DEFAULT '0' NOT NULL,
	"terrain_tons" numeric DEFAULT '0' NOT NULL,
	"asteroids_destroyed" integer DEFAULT 0 NOT NULL,
	"player_hits" integer DEFAULT 0 NOT NULL,
	"hit_all_players" boolean DEFAULT false NOT NULL,
	"time_ms" numeric DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matches_mode_check" CHECK ("matches"."mode" in ('landing', 'race'))
);
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'achievements_global_mode_check') THEN
		ALTER TABLE "achievements" ADD CONSTRAINT "achievements_global_mode_check" CHECK ("achievements"."scope" <> 'global' or "achievements"."mode" is null);
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'achievement_progress_code_fkey') THEN
		ALTER TABLE "achievement_progress" ADD CONSTRAINT "achievement_progress_code_fkey" FOREIGN KEY ("code") REFERENCES "public"."achievements"("code") ON DELETE cascade ON UPDATE no action;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'achievement_progress_user_id_fkey') THEN
		ALTER TABLE "achievement_progress" ADD CONSTRAINT "achievement_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade;
	END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'matches_user_id_fkey') THEN
		ALTER TABLE "matches" ADD CONSTRAINT "matches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade;
	END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "achievements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "achievement_progress" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "matches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "achievements_select_all" ON "achievements";
--> statement-breakpoint
DROP POLICY IF EXISTS "catalogo legible" ON "achievements";
--> statement-breakpoint
CREATE POLICY "achievements_select_all" ON "achievements" FOR SELECT USING (true);
--> statement-breakpoint
DROP POLICY IF EXISTS "achievement_progress_select_own" ON "achievement_progress";
--> statement-breakpoint
DROP POLICY IF EXISTS "progreso propio" ON "achievement_progress";
--> statement-breakpoint
CREATE POLICY "achievement_progress_select_own" ON "achievement_progress" FOR SELECT USING (auth.uid() = user_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "achievement_progress_insert_own" ON "achievement_progress";
--> statement-breakpoint
DROP POLICY IF EXISTS "progreso propio insert" ON "achievement_progress";
--> statement-breakpoint
CREATE POLICY "achievement_progress_insert_own" ON "achievement_progress" FOR INSERT WITH CHECK (auth.uid() = user_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "achievement_progress_update_own" ON "achievement_progress";
--> statement-breakpoint
DROP POLICY IF EXISTS "progreso propio update" ON "achievement_progress";
--> statement-breakpoint
CREATE POLICY "achievement_progress_update_own" ON "achievement_progress" FOR UPDATE USING (auth.uid() = user_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "matches_select_own" ON "matches";
--> statement-breakpoint
CREATE POLICY "matches_select_own" ON "matches" FOR SELECT USING (auth.uid() = user_id);
--> statement-breakpoint
DROP POLICY IF EXISTS "matches_insert_own" ON "matches";
--> statement-breakpoint
CREATE POLICY "matches_insert_own" ON "matches" FOR INSERT WITH CHECK (auth.uid() = user_id);
--> statement-breakpoint
GRANT SELECT ON "achievements" TO authenticated, service_role;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "achievement_progress" TO authenticated, service_role;
--> statement-breakpoint
GRANT SELECT, INSERT ON "matches" TO authenticated, service_role;
--> statement-breakpoint
INSERT INTO "achievements" ("code", "title", "description", "tiers", "unit", "scope", "mode", "metric") VALUES
('ACH-001', 'The Fast and the Furious', 'Alcanza una velocidad de 1000 / 1500 / 2000.', '[1000,1500,2000]', 'U/S', 'global', NULL, 'maxSpeed'),
('ACH-002', 'Controlador aéreo', 'Mantén una velocidad media de 250 / 500 / 750 durante una partida en el modo aterrizaje.', '[250,500,750]', 'U/S', 'match', 'landing', 'avgSpeed'),
('ACH-003', 'Salvador de los dinosaurios', 'Destruye 10 / 35 / 80 asteroides durante una sola partida en el modo carrera.', '[10,35,80]', 'AST', 'match', 'race', 'asteroidsDestroyed'),
('ACH-004', 'Autoestopista galáctico', 'Recorre 10.000 / 50.000 / 100.000 km.', '[10000,50000,100000]', 'KM', 'global', NULL, 'distance'),
('ACH-005', 'Taladro que perfora los cielos', 'Destruye 1000 / 5000 / 10000 toneladas del terreno.', '[1000,5000,10000]', 'T', 'global', NULL, 'terrainTons'),
('ACH-006', 'Tocaorbitales', 'Ataca al menos una vez a todos los jugadores de la partida.', '[1]', 'MATCHES', 'match', NULL, 'hitAllPlayers'),
('ACH-007', 'Machaca orbitales', 'Golpea a jugadores 100 / 500 / 1000 veces.', '[100,500,1000]', 'HITS', 'global', NULL, 'playerHits'),
('ACH-008', 'Soy mejor que tú', 'Logra una puntuación de 10.000 / 20.000 / 50.000.', '[10000,20000,50000]', 'PTS', 'match', NULL, 'score'),
('ACH-009', 'Debería salir a tocar el césped', 'Alcanza una puntuación total de 500.000 / 1.000.000 / 5.000.000.', '[500000,1000000,5000000]', 'PTS', 'global', NULL, 'totalScore')
ON CONFLICT ("code") DO NOTHING;
