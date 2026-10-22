import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres, { type Sql } from 'postgres';
import { schema } from '../database/schema';
import { migrationsFolder } from '../database/migrate';
import { withRls, type Db } from '../database/rls';

/**
 * Base de datos de test: **PGlite**, que es Postgres compilado a
 * WebAssembly, expuesto por un socket local.
 *
 * Por qué no un doble de mano: con la RLS en juego, un doble que
 * "simula" las políticas no demuestra nada. PGlite es Postgres de
 * verdad: crea roles, aplica políticas, resuelve `auth.uid()` y
 * **rechaza** lo que un usuario no puede ver. Los tests comprueban
 * el aislamiento de verdad, no una imitación.
 *
 * Por qué por socket y no con el adaptador `drizzle-orm/pglite`: así el
 * test usa el **mismo driver** (`postgres` + `drizzle-orm/postgres-js`)
 * que producción. Sin casts, sin dos implementaciones que puedan
 * divergir: lo que se prueba es el código que se ejecuta.
 */
export interface TestDatabase {
	/** Cliente de Drizzle, mismo tipo que en producción. */
	db: PostgresJsDatabase<typeof schema>;
	/** Conexión cruda, para sembrar datos. */
	sql: Sql;
	/** URL de postgres de la base de test (para el pool real). */
	url: string;
	/** Cierra todo (pool + servidor). */
	close: () => Promise<void>;
}

/**
 * Levanta una base de datos nueva, con el esquema y las políticas que
 * tiene producción.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
	const pglite = await PGlite.create();
	const server = new PGLiteSocketServer({
		db: pglite,
		port: 0,
		host: '127.0.0.1',
		maxConnections: 8,
	});
	await server.start();

	const url = `postgresql://postgres:postgres@${server.getServerConn()}/postgres`;
	const sql = postgres(url, {
		prepare: false,
		max: 2,
		connect_timeout: 10,
		// Los `DROP POLICY IF EXISTS` de la migración avisan por
		// NOTICE: son el ruido esperado del arranque, no un problema.
		onnotice: () => undefined,
	});
	const db = drizzle(sql, { schema });

	await bootstrapRoles(sql);
	await migrate(db, { migrationsFolder: migrationsFolder() });
	await grantPrivileges(sql);

	return {
		db,
		sql,
		url,
		close: async () => {
			await sql.end();
			await server.stop();
			await pglite.close();
		},
	};
}

/**
 * Lo que Supabase ya tiene en la base de datos: los roles, el schema
 * `auth` con su función `auth.uid()` y la tabla de usuarios.
 *
 * `auth.uid()` se replica tal cual la define Supabase: primero
 * `request.jwt.claim.sub` y, si no está, el `sub` del JSON de
 * `request.jwt.claims`.
 */
async function bootstrapRoles(sql: Sql): Promise<void> {
	await sql.unsafe(`
		create schema if not exists auth;

		create table if not exists auth.users (
			id uuid primary key default gen_random_uuid()
		);

		create or replace function auth.uid() returns uuid
			language sql stable as $$
			select coalesce(
				nullif(current_setting('request.jwt.claim.sub', true), ''),
				(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
			)::uuid
		$$;

		create role anon nologin;
		create role authenticated nologin;
		create role service_role nologin bypassrls;
	`);
}

/**
 * Los permisos por defecto que Supabase da a los roles sobre el schema
 * `public`. Sin ellos, `authenticated` no podría ni leer su propia
 * fila y los tests medirían un error de permisos en vez de la RLS.
 */
async function grantPrivileges(sql: Sql): Promise<void> {
	await sql.unsafe(`
		grant usage on schema public to anon, authenticated, service_role;
		grant usage on schema auth to authenticated, service_role;
		grant select, insert, update, delete on all tables in schema public
			to anon, authenticated, service_role;
	`);
}

/**
 * Crea un usuario en `auth.users` (el "auth" de mentira) para poder
 * sembrar filas que lo referencian.
 */
export async function createAuthUser(sql: Sql, id: string): Promise<void> {
	await sql`insert into auth.users (id) values (${id}) on conflict do nothing`;
}

/**
 * Ejecuta una función con el rol de un usuario (RLS activa). Es la
 * contrapartida de test de `withUserDb`.
 */
export function asUser<T>(
	testDb: TestDatabase,
	userId: string,
	fn: (db: Db) => Promise<T>,
): Promise<T> {
	return withRls(testDb.db, 'authenticated', userId, fn);
}

/** Ejecuta una función con `service_role` (sin RLS). */
export function asAdmin<T>(
	testDb: TestDatabase,
	fn: (db: Db) => Promise<T>,
): Promise<T> {
	return withRls(testDb.db, 'service_role', null, fn);
}
