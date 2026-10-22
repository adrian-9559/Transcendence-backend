import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

/**
 * Configuración de `drizzle-kit` (generación de migraciones y
 *rospection). El dialecto es PostgreSQL; la URL sale de
 * `SUPABASE_DB_URL` (pooler en modo transacción, puerto 6543).
 *
 * `tablesFilter` deja fuera el schema `auth`: es del proveedor y
 * Drizzle no debe intentar gestionarlo (ver `src/database/schema.ts`).
 */
export default defineConfig({
	schema: './src/database/schema.ts',
	out: './drizzle',
	dialect: 'postgresql',
	dbCredentials: {
		url: process.env.SUPABASE_DB_URL ?? '',
	},
	tablesFilter: ['public.*'],
	verbose: true,
	strict: false,
});
