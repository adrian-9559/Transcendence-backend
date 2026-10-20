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
 * Abre una transacción con el rol de RLS indicado y la ejecuta.
 *
 * Cómo se emula la RLS sin PostgREST: Supabase no es magic; lo que
 * hace PostgREST es poner el claims del JWT en la sesión de Postgres
 * y cambiar al rol `authenticated`. Conectando directo hay que hacerlo
 * a mano, que es exactamente lo que hace esta función:
 *
 * 1. `set_config('request.jwt.claims', …, true)` deja el payload del
 *    token en la sesión: es lo que lee `auth.jwt()`.
 * 2. `set_config('request.jwt.claim.sub', …, true)` deja el id del
 *    usuario: es lo que lee `auth.uid()`.
 * 3. `set local role authenticated` baja los privilegios al rol de
 *    usuario, que es el que tiene RLS activado.
 *
 * El `true` final de `set_config` los marca como **locales**: viven
 * solo dentro de la transacción y desaparecen al terminar. Sin eso, el
 * rol y el usuario de una petición se filtrarían a la siguiente
 * (el pool reutiliza conexiones) y un usuario vería los datos de otro.
 *
 * El `sub` que se inyecta es el id **ya validado contra Supabase
 * Auth**, no el payload de un JWT sin verificar: el token llega a
 * `fetchAuthUser()` / `requireAuth()` y se valida contra el servidor
 * de Auth antes de tocar la base de datos.
 */
export async function withRls<T>(
	db: PostgresJsDatabase<typeof schema>,
	role: RlsRole,
	userId: string | null,
	fn: (tx: Db) => Promise<T>,
): Promise<T> {
	return db.transaction(async (tx) => {
		const claims = JSON.stringify(userId ? { sub: userId, role } : { role });
		// Los dos `set_config` van en la misma sentencia: cada viaje de
		// red cuesta latencia y la transacción se paga en cada petición.
		await tx.execute(sql`
			select
				set_config('request.jwt.claims', ${claims}, true),
				set_config('request.jwt.claim.sub', ${userId ?? ''}, true)
		`);
		// `SET LOCAL ROLE` no admite parámetros: el rol viene de
		// código, nunca de la entrada del usuario.
		await tx.execute(sql`set local role ${sql.raw(role)}`);
		return fn(tx);
	});
}
