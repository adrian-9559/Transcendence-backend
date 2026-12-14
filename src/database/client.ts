import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { validateEnv } from '../config/env.validation';
import { logger } from '../common/logger';
import { schema } from './schema';
import { withRls, type Db } from './rls';

export type { Db } from './rls';

/**
 * Pool de conexiones a Postgres y acceso a la base de datos.
 *
 * El backend usa **tres personas** distintas, cada una con su rol:
 *
 * | Helper         | Rol              | RLS   | Para qué                              |
 * | -------------- | ---------------- | ----- | ------------------------------------- |
 * | `withUserDb`   | `authenticated`  | Sí    | Todo lo que hace un usuario con sus datos |
 * | `withAdminDb`  | `service_role`   | No    | Lo que la RLS no sabe expresar        |
 * | `getDb`        | `postgres`       | No    | Migraciones (DDL)                     |
 *
 * `withUserDb` es el que se usa casi siempre: la RLS filtra por
 * `auth.uid()`, así que la consulta no necesita ni saber ni filtrar
 * por el propietario de la fila. El filtro va **además** en el
 * código (defensa en profundidad): si el filtro falla, la RLS sigue
 * 挡住了.
 */

let pool: Sql | null = null;
let db: PostgresJsDatabase<typeof schema> | null = null;

/**
 * EN: Returns the cached Postgres connection pool.
 * ES: Devuelve el pool de conexiones Postgres cacheado.
 * @returns EN: Shared Sql pool instance / ES: instancia compartida del pool Sql.
 */
function getPool(): Sql {
	if (pool) return pool;
	const env = validateEnv();
	pool = postgres(env.SUPABASE_DB_URL, {
		prepare: false,
		max: 5,
		idle_timeout: 20,
		connect_timeout: 10,
	});
	return pool;
}

/**
 * EN: Returns the raw Drizzle client without RLS role.
 * ES: Devuelve el cliente Drizzle crudo sin rol de RLS.
 * @returns EN: Shared Drizzle database client / ES: cliente Drizzle compartido.
 */
export function getDb(): PostgresJsDatabase<typeof schema> {
	if (db) return db;
	db = drizzle(getPool(), { schema });
	return db;
}

/**
 * EN: Runs a callback in a transaction with the user's RLS role.
 * ES: Ejecuta un callback en una transacción con el rol RLS del usuario.
 * @param userId EN: Validated user id seen as auth.uid() / ES: id de usuario validado visto como auth.uid().
 * @param fn EN: Callback receiving the transactional db / ES: callback que recibe la db transaccional.
 * @returns EN: Whatever the callback resolves / ES: lo que resuelva el callback.
 */
export function withUserDb<T>(
	userId: string,
	fn: (db: Db) => Promise<T>,
): Promise<T> {
	return withRls(getDb(), 'authenticated', userId, fn);
}

/**
 * EN: Runs a callback in a transaction with service_role bypassing RLS.
 * ES: Ejecuta un callback en una transacción con service_role sin RLS.
 * @param fn EN: Callback receiving the transactional db / ES: callback que recibe la db transaccional.
 * @returns EN: Whatever the callback resolves / ES: lo que resuelva el callback.
 */
export function withAdminDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
	return withRls(getDb(), 'service_role', null, fn);
}

/**
 * EN: Closes the pool when the server shuts down.
 * ES: Cierra el pool al apagar el servidor.
 * @returns EN: Nothing; returns early when no pool is open / ES: Nada; retorna antes si no hay pool abierto.
 */
export async function closeDb(): Promise<void> {
	if (!pool) return;
	const closing = pool;
	pool = null;
	db = null;
	await closing.end();
	logger.log('Database pool closed');
}

/**
 * EN: Closes the pool for tests while the process stays alive.
 * ES: Cierra el pool para los tests aunque el proceso siga vivo.
 * @returns EN: Nothing. / ES: Nada.
 */
export async function resetDb(): Promise<void> {
	await closeDb();
}
