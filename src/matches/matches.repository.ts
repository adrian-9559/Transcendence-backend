import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import { matches } from '../database/schema';
import type { Db } from '../database/client';
import type { RecordMatchRequest } from '../models';

/**
 * Acceso a la tabla `matches`: una fila por `POST /api/matches`.
 * Solo inserción y lectura propia (lo impone la RLS); no hay
 * actualización ni borrado.
 */

/** Partida registrada, con los nombres del contrato público. */
export interface MatchRow {
	id: string;
	recordedAt: string;
}

/** Registra la partida del piloto y devuelve su id y su fecha. */
/**
 * EN: Inserts the pilot match and returns its id and date.
 * ES: Inserta la partida del piloto y devuelve su id y su fecha.
 * @param db EN: Database handle. / ES: Conexión a la base de datos.
 * @param userId EN: Owner pilot id. / ES: Id del piloto propietario.
 * @param input EN: Validated match payload. / ES: Datos validados de la partida.
 * @returns EN: Inserted match id and recorded date. / ES: Id de la partida insertada y fecha de registro.
 */
export async function insertMatch(
	db: Db,
	userId: string,
	input: RecordMatchRequest,
): Promise<MatchRow> {
	try {
		const rows = await db
			.insert(matches)
			.values({
				userId,
				mode: input.mode,
				score: String(input.score),
				maxSpeed: String(input.maxSpeed),
				avgSpeed: String(input.avgSpeed),
				distance: String(input.distance),
				terrainTons: String(input.terrainTons),
				asteroidsDestroyed: input.asteroidsDestroyed,
				playerHits: input.playerHits,
				hitAllPlayers: input.hitAllPlayers,
				fuel: String(input.fuel),
				timeMs: String(input.timeMs),
			})
			.returning({ id: matches.id, createdAt: matches.createdAt });
		const row = rows[0];
		if (!row) throw ApiError.internal('Database returned an empty match row');
		return { id: row.id, recordedAt: row.createdAt.toISOString() };
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapDatabaseError(error, {
			label: 'Matches',
			operation: 'write',
			message: 'Matches are unavailable',
		});
	}
}
