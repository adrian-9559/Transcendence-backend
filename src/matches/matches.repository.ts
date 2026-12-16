import { and, desc, eq, sql } from 'drizzle-orm';
import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import { matches } from '../database/schema';
import type { Db } from '../database/client';
import type {
	MatchHistoryEntry,
	MatchMode,
	MatchOutcome,
	RecordMatchRequest,
} from '../models';

/**
 * Acceso a la tabla `matches`: una fila por `POST /api/matches`.
 * Inserción y lectura propia (lo impone la RLS). La única
 * actualización es apuntar el resultado (`outcome`) una vez; no hay
 * borrado.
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
				outcome: input.outcome ?? null,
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

/** Error de lectura de partidas, con el mensaje del contrato. */
function readError(error: unknown): ApiError {
	if (error instanceof ApiError) return error;
	return mapDatabaseError(error, {
		label: 'Matches',
		operation: 'read',
		message: 'Matches are unavailable',
	});
}

/**
 * EN: Lists one page of the pilot matches, newest first.
 * ES: Lista una página de las partidas del piloto, de la más nueva a la más vieja.
 * @param db EN: Database handle (user role: RLS keeps it to own rows). / ES: Conexión a la base de datos (rol de usuario: la RLS la deja en las propias).
 * @param userId EN: Owner pilot id. / ES: Id del piloto propietario.
 * @param limit EN: Page size. / ES: Tamaño de página.
 * @param offset EN: Rows to skip. / ES: Filas a saltar.
 * @returns EN: Matches of the page. / ES: Partidas de la página.
 */
export async function listMatches(
	db: Db,
	userId: string,
	limit: number,
	offset: number,
): Promise<MatchHistoryEntry[]> {
	try {
		const rows = await db
			.select({
				id: matches.id,
				mode: matches.mode,
				score: matches.score,
				timeMs: matches.timeMs,
				outcome: matches.outcome,
				createdAt: matches.createdAt,
			})
			.from(matches)
			.where(eq(matches.userId, userId))
			.orderBy(desc(matches.createdAt), desc(matches.id))
			.limit(limit)
			.offset(offset);
		return rows.map((row) => ({
			id: row.id,
			mode: row.mode as MatchMode,
			score: Number(row.score),
			timeMs: Number(row.timeMs),
			outcome: (row.outcome as MatchOutcome | null) ?? null,
			recordedAt: row.createdAt.toISOString(),
		}));
	} catch (error) {
		throw readError(error);
	}
}

/**
 * EN: Counts the pilot matches and finds the best single-match score.
 * ES: Cuenta las partidas del piloto y busca la mejor puntuación en una sola partida.
 * @param db EN: Database handle. / ES: Conexión a la base de datos.
 * @param userId EN: Owner pilot id. / ES: Id del piloto propietario.
 * @returns EN: Total matches, landed matches and best score (null without matches). / ES: Total de partidas, aterrizajes y mejor puntuación (null sin partidas).
 */
export async function summarizeMatches(
	db: Db,
	userId: string,
): Promise<{ total: number; landed: number; best: number | null }> {
	try {
		const rows = await db
			.select({
				total: sql<number>`count(*)::int`,
				landed: sql<number>`(count(*) filter (where ${matches.outcome} = 'landed'))::int`,
				best: sql<string | null>`max(${matches.score})`,
			})
			.from(matches)
			.where(eq(matches.userId, userId));
		const row = rows[0];
		return {
			total: row?.total ?? 0,
			landed: row?.landed ?? 0,
			best: row?.best == null ? null : Number(row.best),
		};
	} catch (error) {
		throw readError(error);
	}
}

/**
 * Apunta cómo acabó una partida. Solo la del propio piloto y solo una
 * vez: si ya tenía otro resultado no se cambia (devuelve `conflict`).
 * Repetir el mismo resultado no es un error.
 */
/**
 * EN: Sets the outcome of the pilot own match, only once.
 * ES: Apunta el resultado de una partida del propio piloto, solo una vez.
 * @param db EN: Database handle (service role: the RLS has no update policy). / ES: Conexión a la base de datos (service role: la RLS no tiene política de update).
 * @param userId EN: Owner pilot id; the update is scoped to it. / ES: Id del piloto propietario; el update se limita a él.
 * @param matchId EN: Match id. / ES: Id de la partida.
 * @param outcome EN: How the match ended. / ES: Cómo acabó la partida.
 * @returns EN: 'set', 'missing' (not found or not own) or 'conflict' (already had another outcome). / ES: 'set', 'missing' (no existe o no es suya) o 'conflict' (ya tenía otro resultado).
 */
export async function setMatchOutcome(
	db: Db,
	userId: string,
	matchId: string,
	outcome: MatchOutcome,
): Promise<'set' | 'missing' | 'conflict'> {
	try {
		const own = and(eq(matches.id, matchId), eq(matches.userId, userId));
		const current = await db
			.select({ outcome: matches.outcome })
			.from(matches)
			.where(own)
			.limit(1);
		const row = current[0];
		if (!row) return 'missing';
		if (row.outcome === outcome) return 'set';
		if (row.outcome !== null) return 'conflict';
		await db
			.update(matches)
			.set({ outcome })
			.where(and(own, sql`${matches.outcome} is null`));
		return 'set';
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapDatabaseError(error, {
			label: 'Matches',
			operation: 'write',
			message: 'Matches are unavailable',
		});
	}
}
