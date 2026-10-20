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
 *挡住了.
 */

let pool: Sql | null = null;
let db: PostgresJsDatabase<typeof schema> | null = null;

/**
 * Conexión (pool) a Postgres. Se cachea: abrir una conexión por
 * petición es caro y el pooler de Supabase no lo agradece.
 */
function getPool(): Sql {
	if (pool) return pool;
	const env = validateEnv();
	pool = postgres(env.SUPABASE_DB_URL, {
		// Obligatorio con el pooler de Supabase en modo transacción: las
		// sentencias preparadas sobreviven al cambio de conexión de
		// backend y Postgres se queja ("prepared statement already
		// exists").
		prepare: false,
		// Pocas conexiones: el plan de Render es de 0,1 CPU y el pooler
		// de Supabase multiplexa. Menos conexiones, menos latencia por
		// culpa del propio servidor.
		max: 5,
		idle_timeout: 20,
		connect_timeout: 10,
	});
	return pool;
}

/**
 * Cliente de Drizzle sobre el pool. Sin rol: es el nivel "crudo", con
 * el rol `postgres` (que ignora la RLS). Solo lo usa el migrador.
 */
export function getDb(): PostgresJsDatabase<typeof schema> {
	if (db) return db;
	db = drizzle(getPool(), { schema });
	return db;
}

/**
 * Transacción con el rol del usuario y sus claims de RLS.
 *
 * `userId` es el id **validado contra Supabase Auth**: es lo que
 * acaba viendo `auth.uid()` en las políticas.
 */
export function withUserDb<T>(
	userId: string,
	fn: (db: Db) => Promise<T>,
): Promise<T> {
	return withRls(getDb(), 'authenticated', userId, fn);
}

/**
 * Transacción con `service_role`: ignora la RLS.
 *
 * Se usa para lo que las políticas no pueden expresar (invitar a
 * alguien a un grupo, listar los miembros, enriquecer perfiles de
 * otros). Cada uso debe estar justificado por una comprobación
 * previa en el código.
 */
export function withAdminDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
	return withRls(getDb(), 'service_role', null, fn);
}

/** Cierra el pool. Se llama al apagar el servidor. */
export async function closeDb(): Promise<void> {
	if (!pool) return;
	const closing = pool;
	pool = null;
	db = null;
	await closing.end();
	logger.log('Database pool closed');
}

/** Solo para tests: cierra el pool aunque el proceso siga vivo. */
export async function resetDb(): Promise<void> {
	await closeDb();
}
