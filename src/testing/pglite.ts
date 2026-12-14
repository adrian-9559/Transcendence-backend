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
 * EN: Starts a fresh test database with the production schema and policies.
 * ES: Levanta una base de datos nueva, con el esquema y las políticas que tiene producción.
 * @returns EN: Test database handles. / ES: Manejadores de la base de datos de pruebas.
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
		/**
		 * EN: Stops the pool, the socket server and the database.
		 * ES: Detiene el pool, el servidor de sockets y la base de datos.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		close: async () => {
			await sql.end();
			await server.stop();
			await pglite.close();
		},
	};
}

/**
 * EN: Recreates the Supabase-provided roles, auth schema, users table and auth.uid().
 * ES: Recrea los roles, el esquema `auth`, la tabla de usuarios y `auth.uid()` que Supabase ya trae.
 * @param sql EN: Raw connection for DDL. / ES: Conexión directa para el DDL.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Grants the default Supabase privileges over the public schema.
 * ES: Otorga los privilegios por defecto de Supabase sobre el esquema `public`.
 * @param sql EN: Raw connection for DDL. / ES: Conexión directa para el DDL.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Creates a user in auth.users for seeding referenced rows.
 * ES: Crea un usuario en `auth.users` para sembrar filas que lo referencian.
 * @param sql EN: Raw connection for the insert. / ES: Conexión directa para la inserción.
 * @param id EN: User id to insert. / ES: Identificador del usuario a insertar.
 * @returns EN: Nothing. / ES: Nada.
 */
export async function createAuthUser(sql: Sql, id: string): Promise<void> {
	await sql`insert into auth.users (id) values (${id}) on conflict do nothing`;
}

/**
 * EN: Runs a function with a user role and RLS active.
 * ES: Ejecuta una función con el rol de un usuario y la RLS activa.
 * @param testDb EN: Test database handles. / ES: Manejadores de la base de datos de pruebas.
 * @param userId EN: Id of the user to impersonate. / ES: Identificador del usuario a suplantar.
 * @param fn EN: Callback receiving the scoped database. / ES: Función que recibe la base acotada.
 * @returns EN: Whatever the callback resolves. / ES: Lo que resuelva la función.
 */
export function asUser<T>(
	testDb: TestDatabase,
	userId: string,
	fn: (db: Db) => Promise<T>,
): Promise<T> {
	return withRls(testDb.db, 'authenticated', userId, fn);
}

/**
 * EN: Runs a function with the service_role role (RLS bypassed).
 * ES: Ejecuta una función con `service_role` (sin RLS).
 * @param testDb EN: Test database handles. / ES: Manejadores de la base de datos de pruebas.
 * @param fn EN: Callback receiving the admin database. / ES: Función que recibe la base de administración.
 * @returns EN: Whatever the callback resolves. / ES: Lo que resuelva la función.
 */
export function asAdmin<T>(
	testDb: TestDatabase,
	fn: (db: Db) => Promise<T>,
): Promise<T> {
	return withRls(testDb.db, 'service_role', null, fn);
}
