import { type ExtractTablesWithRelations, sql } from 'drizzle-orm';
import { type PgTransaction } from 'drizzle-orm/pg-core';
import {
	type PostgresJsDatabase,
	type PostgresJsQueryResultHKT,
} from 'drizzle-orm/postgres-js';
import { schema } from './schema';

/**
 * Rol con el que se ejecutan las consultas.
 *
 * - `authenticated`: el usuario de la petición. Las políticas RLS lo
 *   limitan a sus propias filas.
 * - `service_role`: bypass de RLS. Se usa para lo que la RLS no
 *   expresa ("un miembro puede invitar a otro", por ejemplo), siempre
 *   después de comprobar en el código que quien pide tiene derecho.
 */
export type RlsRole = 'authenticated' | 'service_role';

/**
 * Manejador de base de datos que reciben los repositorios.
 *
 * Es el tipo de una **transacción** (no el de la conexión): todo lo
 * que hace un repositorio ocurre dentro de la misma transacción, con
 * el rol y los claims ya fijados. Por eso dos consultas seguidas de un
 * repositorio son coherentes entre sí (leer y luego escribir no pueden
 * verse en medio).
 */
export type Db = PgTransaction<
	PostgresJsQueryResultHKT,
	typeof schema,
	ExtractTablesWithRelations<typeof schema>
>;

/**
 * EN: Opens a transaction with the given RLS role and claims.
 * ES: Abre una transacción con el rol RLS y claims indicados.
 * @param db EN: Drizzle database client / ES: cliente Drizzle de base de datos.
 * @param role EN: RLS role to assume / ES: rol RLS a asumir.
 * @param userId EN: Validated user id, null for service_role / ES: id de usuario validado, null para service_role.
 * @param fn EN: Callback receiving the transactional db / ES: callback que recibe la db transaccional.
 * @returns EN: Whatever the callback resolves / ES: lo que resuelva el callback.
 */
export async function withRls<T>(
	db: PostgresJsDatabase<typeof schema>,
	role: RlsRole,
	userId: string | null,
	fn: (tx: Db) => Promise<T>,
): Promise<T> {
	return db.transaction(async (tx) => {
		const claims = JSON.stringify(userId ? { sub: userId, role } : { role });
		await tx.execute(sql`
			select
				set_config('request.jwt.claims', ${claims}, true),
				set_config('request.jwt.claim.sub', ${userId ?? ''}, true)
		`);
		await tx.execute(sql`set local role ${sql.raw(role)}`);
		return fn(tx);
	});
}
