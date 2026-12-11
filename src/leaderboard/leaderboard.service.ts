import { fetchAuthUser } from '../auth/auth.service';
import { withAdminDb } from '../database/client';
import { toProfileView } from '../profiles/profiles.repository';
import type {
	LeaderboardEntry,
	LeaderboardPeriod,
	LeaderboardQuery,
	LeaderboardResponse,
} from '../models';
import {
	countLeaderboardPilots,
	findLeaderboardPage,
	findMyPosition,
	type LeaderboardFilters,
	type LeaderboardRow,
} from './leaderboard.repository';

/**
 * `GET /api/leaderboard` — el ranking, calculado en vivo sobre
 * `matches`.
 *
 * Flujo: valida el token (como el resto de rutas), resuelve los
 * filtros y pide **en la misma transacción** tres lecturas con
 * `service_role` —la página, el total y la posición propia— para que
 * las tres vean el mismo estado de la base.
 *
 * La RLS no puede expresar un ranking (hay que leer partidas de
 * otros), así que el acceso es `withAdminDb`: el servicio justifica el
 * bypass comprobando antes quién pide y **solo** devuelve agregados
 * públicos (posición, valor, nombre, nivel y avatar). Nunca sale una
 * partida individual de otro piloto.
 */

/** Ventanas rodantes de `period`, en milisegundos desde ahora. */
const PERIOD_WINDOWS_MS: Record<LeaderboardPeriod, number | null> = {
	day: 24 * 60 * 60 * 1000,
	week: 7 * 24 * 60 * 60 * 1000,
	month: 30 * 24 * 60 * 60 * 1000,
	all: null,
};

/**
 * Convierte la query ya validada en los filtros de la consulta y en el
 * eco que vuelve en la respuesta. `period` manda sobre el reloj (y es
 * excluyente con `from`/`to`, lo impuso el esquema); `from`/`to`
 * explícitos se normalizan a ISO.
 */
/**
 * EN: Resolves the validated query into filters and echoable dates.
 * ES: Convierte la query validada en filtros y fechas para el eco.
 * @param query EN: Validated leaderboard query. / ES: Query validada del ranking.
 * @returns EN: Database filters plus ISO from and to. / ES: Filtros de base de datos más from y to en ISO.
 */
function resolveFilters(query: LeaderboardQuery): {
	filters: LeaderboardFilters;
	from: string | null;
	to: string | null;
} {
	const from = query.from !== undefined ? new Date(query.from) : null;
	const to = query.to !== undefined ? new Date(query.to) : null;
	const window = PERIOD_WINDOWS_MS[query.period];

	return {
		filters: {
			metric: query.metric,
			mode: query.mode,
			from: window === null ? from : new Date(Date.now() - window),
			to: window === null ? to : null,
			scope: query.scope,
		},
		from: from === null ? null : from.toISOString(),
		to: to === null ? null : to.toISOString(),
	};
}

/** Fila cruda → entrada del contrato público. */
/**
 * EN: Converts a raw row into a public leaderboard entry.
 * ES: Convierte una fila cruda en una entrada pública del ranking.
 * @param row EN: Raw ranking row with profile columns. / ES: Fila cruda del ranking con columnas de perfil.
 * @returns EN: Public leaderboard entry. / ES: Entrada pública del ranking.
 */
function toEntry(row: LeaderboardRow): LeaderboardEntry {
	const view = toProfileView(row);
	return {
		rank: Number(row.rank),
		pilot: {
			id: row.userId,
			name: view.name,
			level: view.level,
			avatar: view.avatar,
			avatarUrl: view.avatarUrl,
		},
		value: Number(row.value),
		matchesPlayed: row.matchesPlayed,
	};
}

/** Posición propia de la misma forma que una entrada. */
/**
 * EN: Converts a raw own position into the public me block.
 * ES: Convierte la posición propia cruda en el bloque público me.
 * @param position EN: Raw rank, value and matches played. / ES: Rango, valor y partidas jugadas en crudo.
 * @returns EN: Public own position. / ES: Posición propia pública.
 */
function toMe(position: {
	rank: string;
	value: string;
	matchesPlayed: number;
}) {
	return {
		rank: Number(position.rank),
		value: Number(position.value),
		matchesPlayed: position.matchesPlayed,
	};
}

/**
 * EN: Returns the leaderboard page, total and own position for the pilot.
 * ES: Devuelve la página del ranking, el total y la posición propia del piloto.
 * @param accessToken EN: Bearer access token of the pilot. / ES: Token de acceso del piloto.
 * @param query EN: Validated leaderboard query. / ES: Query validada del ranking.
 * @returns EN: Page entries, total and own position; me is null when the pilot has no matches. / ES: Entradas de la página, total y posición propia; me es null cuando el piloto no tiene partidas.
 */
export async function getLeaderboard(
	accessToken: string,
	query: LeaderboardQuery,
): Promise<LeaderboardResponse> {
	const me = await fetchAuthUser(accessToken);
	const { filters, from, to } = resolveFilters(query);

	/**
	 * EN: Reads page, total and own position in one admin transaction.
	 * ES: Lee página, total y posición propia en una transacción de administración.
	 * @param db EN: Admin database handle. / ES: Conexión de administración a la base de datos.
	 * @returns EN: Page rows, pilot total and own position. / ES: Filas de la página, total de pilotos y posición propia.
	 */
	const [rows, total, position] = await withAdminDb((db) =>
		Promise.all([
			findLeaderboardPage(db, me.id, filters, query.limit, query.offset),
			countLeaderboardPilots(db, me.id, filters),
			findMyPosition(db, me.id, filters),
		]),
	);

	return {
		entries: rows.map(toEntry),
		total,
		limit: query.limit,
		offset: query.offset,
		filters: {
			metric: query.metric,
			mode: query.mode,
			period: query.period,
			from,
			to,
			scope: query.scope,
		},
		me: position === null ? null : toMe(position),
	};
}
