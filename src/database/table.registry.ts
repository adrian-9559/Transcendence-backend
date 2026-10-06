/**
 * Fuente de verdad del schema: tablas que la herramienta schema-sync
 * verifica al arrancar y crea si faltan (con DB_SYNC=true).
 *
 * Convención para añadir una tabla:
 * 1. Nombre en snake_case.
 * 2. DDL con CREATE TABLE IF NOT EXISTS (idempotente ante arranques
 *    simultáneos; lo impone table.registry.spec.ts).
 * 3. Tipos Postgres estándar; nada específico de un proveedor.
 * 4. El DDL puede llevar varias sentencias separadas por `;`
 *    (schema-sync las ejecuta una a una): tabla primero y políticas
 *    RLS después. Cada sentencia debe ser idempotente por sí misma
 *    (`IF NOT EXISTS` / `DROP ... IF EXISTS`).
 */
export interface TableDefinition {
	name: string;
	ddl: string;
}

export const TABLES: TableDefinition[] = [
	{
		name: 'profiles',
		ddl: `CREATE TABLE IF NOT EXISTS profiles (
			user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
			theme text CHECK (theme IS NULL OR theme IN ('cyan', 'magenta', 'lime', 'amber', 'crimson', 'violet', 'acid')),
			avatar_shape text CHECK (avatar_shape IS NULL OR avatar_shape IN ('Circle', 'Cube', 'Pill', 'Hexagon', 'Hex flat', 'Star', 'Heart', 'Flower', 'Sun', 'Diamond', 'Egg', 'Ghost')),
			avatar_eyes text CHECK (avatar_eyes IS NULL OR avatar_eyes IN ('Slant', 'Dots', 'Squares', 'Almonds', 'Rings', 'Hearts', 'Sparkles', 'Stars', 'Diamonds')),
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			CHECK ((avatar_shape IS NULL) = (avatar_eyes IS NULL))
		);
		ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "profiles_select_own" ON profiles;
		CREATE POLICY "profiles_select_own" ON profiles FOR SELECT USING (auth.uid() = user_id);
		DROP POLICY IF EXISTS "profiles_insert_own" ON profiles;
		CREATE POLICY "profiles_insert_own" ON profiles FOR INSERT WITH CHECK (auth.uid() = user_id);
		DROP POLICY IF EXISTS "profiles_update_own" ON profiles;
		CREATE POLICY "profiles_update_own" ON profiles FOR UPDATE USING (auth.uid() = user_id);`,
	},
];
