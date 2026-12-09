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
function toEntry(row: LeaderboardRow): LeaderboardEntry {
	// Reutiliza el saneado de perfil: nombres vacíos, avatares de otra
	// versión y fotos del bucket quedan igual que en /api/users/:id.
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

export async function getLeaderboard(
	accessToken: string,
	query: LeaderboardQuery,
): Promise<LeaderboardResponse> {
	const me = await fetchAuthUser(accessToken);
	const { filters, from, to } = resolveFilters(query);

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
