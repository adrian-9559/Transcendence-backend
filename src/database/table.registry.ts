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
			theme text CHECK (theme IS NULL OR theme IN ('cyan', 'magenta', 'lime', 'amber', 'crimson', 'violet', 'acid', 'mono')),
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
	{
		name: 'friendships',
		ddl: `CREATE TABLE IF NOT EXISTS friendships (
			requester_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
			addressee_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
			status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now(),
			PRIMARY KEY (requester_id, addressee_id),
			CHECK (requester_id <> addressee_id)
		);
		ALTER TABLE friendships ENABLE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "friendships_select_involved" ON friendships;
		CREATE POLICY "friendships_select_involved" ON friendships FOR SELECT USING (auth.uid() = requester_id OR auth.uid() = addressee_id);
		DROP POLICY IF EXISTS "friendships_insert_requester" ON friendships;
		CREATE POLICY "friendships_insert_requester" ON friendships FOR INSERT WITH CHECK (auth.uid() = requester_id);
		DROP POLICY IF EXISTS "friendships_update_addressee" ON friendships;
		CREATE POLICY "friendships_update_addressee" ON friendships FOR UPDATE USING (auth.uid() = addressee_id);
		DROP POLICY IF EXISTS "friendships_delete_involved" ON friendships;
		CREATE POLICY "friendships_delete_involved" ON friendships FOR DELETE USING (auth.uid() = requester_id OR auth.uid() = addressee_id);`,
	},
	{
		name: 'groups',
		ddl: `CREATE TABLE IF NOT EXISTS groups (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 50),
			created_by uuid NULL REFERENCES auth.users (id) ON DELETE SET NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		);
		ALTER TABLE groups ENABLE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "groups_select_member" ON groups;
		CREATE POLICY "groups_select_member" ON groups FOR SELECT USING (auth.uid() = created_by OR EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = groups.id AND m.user_id = auth.uid()));
		DROP POLICY IF EXISTS "groups_insert_creator" ON groups;
		CREATE POLICY "groups_insert_creator" ON groups FOR INSERT WITH CHECK (auth.uid() = created_by);
		DROP POLICY IF EXISTS "groups_delete_creator" ON groups;
		CREATE POLICY "groups_delete_creator" ON groups FOR DELETE USING (auth.uid() = created_by);`,
	},
	{
		name: 'group_members',
		ddl: `CREATE TABLE IF NOT EXISTS group_members (
			group_id uuid NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
			user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
			joined_at timestamptz NOT NULL DEFAULT now(),
			PRIMARY KEY (group_id, user_id)
		);
		ALTER TABLE group_members ENABLE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "group_members_select_member" ON group_members;
		CREATE POLICY "group_members_select_member" ON group_members FOR SELECT USING (auth.uid() = user_id);`,
	},
	{
		name: 'messages',
		ddl: `CREATE TABLE IF NOT EXISTS messages (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			sender_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
			recipient_id uuid NULL REFERENCES auth.users (id) ON DELETE CASCADE,
			group_id uuid NULL REFERENCES groups (id) ON DELETE CASCADE,
			body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
			created_at timestamptz NOT NULL DEFAULT now(),
			CHECK (sender_id <> recipient_id),
			CHECK ((recipient_id IS NULL) <> (group_id IS NULL))
		);
		CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at DESC);
		CREATE INDEX IF NOT EXISTS messages_group_idx ON messages (group_id, created_at DESC);
		ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
		DROP POLICY IF EXISTS "messages_select_involved" ON messages;
		CREATE POLICY "messages_select_involved" ON messages FOR SELECT USING (auth.uid() = sender_id OR auth.uid() = recipient_id OR (group_id IS NOT NULL AND EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = messages.group_id AND m.user_id = auth.uid())));
		DROP POLICY IF EXISTS "messages_insert_sender" ON messages;
		CREATE POLICY "messages_insert_sender" ON messages FOR INSERT WITH CHECK (auth.uid() = sender_id AND (group_id IS NULL OR EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = messages.group_id AND m.user_id = auth.uid())));`,
	},
];
