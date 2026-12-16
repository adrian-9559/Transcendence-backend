import { sql, type SQL } from 'drizzle-orm';
import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import type { Db } from '../database/client';
import type {
	LeaderboardMetric,
	LeaderboardMode,
	LeaderboardScope,
} from '../models';

/**
 * Acceso al leaderboard: la agregación que hay detrás de
 * `GET /api/leaderboard`.
 *
 * **Por qué `service_role`** (lo abre el servicio con `withAdminDb`):
 * la RLS solo deja leer las partidas propias (`matches_select_own`), y
 * un ranking es, por definición, leer las de los demás. Por eso aquí
 * solo se devuelven **agregados públicos** —posición, valor, nombre,
 * nivel y avatar— nunca una partida individual de otro piloto.
 *
 * **Por qué en vivo y no una tabla resumen**: los filtros (métrica,
 * modo, periodo, amigos) se aplican sobre los datos crudos; una tabla
 * resumen solo precalcularía uno de ellos y se desviaría al fallar una
 * escritura. El coste se doma con los índices `matches_user_id_idx` y
 * `matches_created_at_idx`.
 *
 * El SQL es crudo (CTE + ventana) porque Drizzle no expone `rank()
 * over` de forma cómoda: los **valores nunca se interpolan a mano**,
 * van como parámetros (`${…}`) y la métrica sale de un `Record` cerrado
 * cuyas claves son el enum validado por Zod.
 */

/** Filtros ya resueltos (con las fechas convertidas a `Date`). */
export type LeaderboardFilters = {
	metric: LeaderboardMetric;
	mode: LeaderboardMode;
	/** Límite inferior de `created_at`, inclusive. */
	from: Date | null;
	/** Límite superior de `created_at`, exclusivo. */
	to: Date | null;
	scope: LeaderboardScope;
};

/** Fila cruda del ranking, ya con las columnas del perfil. */
export type LeaderboardRow = {
	/** `rank()` de Postgres: bigint → string en el driver. */
	rank: string;
	userId: string;
	/** `numeric` → string en el driver. */
	value: string;
	matchesPlayed: number;
	name: string | null;
	theme: string | null;
	avatarShape: string | null;
	avatarEyes: string | null;
	avatarColor: string | null;
	avatarUrl: string | null;
	level: number;
};

/** Posición del piloto que pide la página (fila cruda). */
export type LeaderboardPositionRow = {
	rank: string;
	value: string;
	matchesPlayed: number;
};

/**
 * Cómo agrega cada métrica. Claves gemelas de `LEADERBOARD_METRICS`:
 * si se añade una métrica al enum y falta aquí, TypeScript falla en el
 * `Record`.
 *
 * - `sum` → acumulado (lo que pide un ranking "total").
 * - `max` → mejor marca individual (`bestScore`, `maxSpeed`, `avgSpeed`).
 * - `count` → nº de partidas.
 */
const AGGREGATIONS: Record<LeaderboardMetric, string> = {
	score: 'sum(m.score)',
	bestScore: 'max(m.score)',
	distance: 'sum(m.distance)',
	terrainTons: 'sum(m.terrain_tons)',
	playerHits: 'sum(m.player_hits)',
	asteroidsDestroyed: 'sum(m.asteroids_destroyed)',
	maxSpeed: 'max(m.max_speed)',
	avgSpeed: 'max(m.avg_speed)',
	fuel: 'sum(m.fuel)',
	timeMs: 'sum(m.time_ms)',
	matchesPlayed: 'count(*)',
};

/** Condiciones de filtrado, unidas por `and` (todas entre paréntesis). */
/**
 * EN: Builds the WHERE conditions joined by and.
 * ES: Construye las condiciones WHERE unidas por and.
 * @param filters EN: Resolved metric, mode, dates and scope. / ES: Métrica, modo, fechas y ámbito resueltos.
 * @param meId EN: Requesting pilot id, or null for a guest. / ES: Id del piloto que pide, o null para un invitado.
 * @returns EN: True when no filters apply, otherwise the conditions joined by and. / ES: True cuando no hay filtros, si no las condiciones unidas por and.
 */
function conditions(filters: LeaderboardFilters, meId: string | null): SQL {
	const parts: SQL[] = [];
	if (filters.mode !== 'all') parts.push(sql`m.mode = ${filters.mode}`);
	if (filters.from)
		parts.push(sql`m.created_at >= ${filters.from.toISOString()}`);
	if (filters.to) parts.push(sql`m.created_at < ${filters.to.toISOString()}`);
	/* Con `meId` null (invitado) las comparaciones con `null::uuid` nunca
	   son ciertas y `friends` sale vacío; el servicio ya responde 401
	   antes de llegar aquí. */
	if (filters.scope === 'friends') {
		parts.push(sql`(
			m.user_id = ${meId}::uuid
			or exists (
				select 1 from friendships fr
				where fr.status = 'accepted'
					and (
						(fr.requester_id = ${meId}::uuid and fr.addressee_id = m.user_id)
						or (fr.addressee_id = ${meId}::uuid and fr.requester_id = m.user_id)
					)
			)
		)`);
	}
	if (parts.length === 0) return sql`true`;
	return parts.reduce((left, right) => sql`${left} and ${right}`);
}

/**
 * CTE compartido por las tres consultas: `agg` agrupa por piloto con la
 * métrica elegida y `rank` le pone la posición con empates (1, 1, 3).
 * Usar el mismo CTE garantiza que página, total y posición propia
 * coincidan aunque entre dos partidas justo entre una fila nueva.
 */
/**
 * EN: Builds the shared CTE that aggregates and ranks pilots.
 * ES: Construye el CTE compartido que agrupa y ordena a los pilotos.
 * @param filters EN: Resolved metric, mode, dates and scope. / ES: Métrica, modo, fechas y ámbito resueltos.
 * @param meId EN: Requesting pilot id, or null for a guest. / ES: Id del piloto que pide, o null para un invitado.
 * @returns EN: SQL fragment with the agg and ranked CTEs. / ES: Fragmento SQL con los CTE agg y ranked.
 */
function rankedCte(filters: LeaderboardFilters, meId: string | null): SQL {
	const aggregation = AGGREGATIONS[filters.metric];
	return sql`
		with agg as (
			select
				m.user_id as user_id,
				${sql.raw(aggregation)} as value,
				count(*)::int as matches_played
			from matches m
			where ${conditions(filters, meId)}
			group by m.user_id
		),
		ranked as (
			select
				a.user_id,
				a.value,
				a.matches_played,
				rank() over (order by a.value desc) as rank
			from agg a
		)
	`;
}

/** Página del ranking. Orden estable: valor, nombre, id. */
/**
 * EN: Returns one stable-ordered leaderboard page.
 * ES: Devuelve una página del ranking en orden estable.
 * @param db EN: Database handle. / ES: Conexión a la base de datos.
 * @param meId EN: Requesting pilot id, or null for a guest. / ES: Id del piloto que pide, o null para un invitado.
 * @param filters EN: Resolved metric, mode, dates and scope. / ES: Métrica, modo, fechas y ámbito resueltos.
 * @param limit EN: Maximum rows to return. / ES: Máximo de filas a devolver.
 * @param offset EN: Rows to skip. / ES: Filas a omitir.
 * @returns EN: Page rows with profile columns; empty array past the last page. / ES: Filas de la página con columnas de perfil; array vacío pasada la última página.
 */
export async function findLeaderboardPage(
	db: Db,
	meId: string | null,
	filters: LeaderboardFilters,
	limit: number,
	offset: number,
): Promise<LeaderboardRow[]> {
	try {
		const rows = await db.execute<LeaderboardRow>(sql`
			${rankedCte(filters, meId)}
			select
				r.rank,
				r.user_id as "userId",
				r.value,
				r.matches_played as "matchesPlayed",
				p.name,
				p.theme,
				p.avatar_shape as "avatarShape",
				p.avatar_eyes as "avatarEyes",
				p.avatar_color as "avatarColor",
				p.avatar_url as "avatarUrl",
				p.level
			from ranked r
			left join profiles p on p.user_id = r.user_id
			order by r.value desc, p.name asc nulls last, r.user_id asc
			limit ${limit} offset ${offset}
		`);
		return rows;
	} catch (error) {
		throw mapLeaderboardError(error, 'read');
	}
}

/** Cuántos pilotos entran en el ranking con estos filtros. */
/**
 * EN: Counts how many pilots enter the ranking with these filters.
 * ES: Cuenta cuántos pilotos entran en el ranking con estos filtros.
 * @param db EN: Database handle. / ES: Conexión a la base de datos.
 * @param meId EN: Requesting pilot id, or null for a guest. / ES: Id del piloto que pide, o null para un invitado.
 * @param filters EN: Resolved metric, mode, dates and scope. / ES: Métrica, modo, fechas y ámbito resueltos.
 * @returns EN: Number of ranked pilots; 0 when no pilot matches the filters. / ES: Número de pilotos en el ranking; 0 cuando ningún piloto cumple los filtros.
 */
export async function countLeaderboardPilots(
	db: Db,
	meId: string | null,
	filters: LeaderboardFilters,
): Promise<number> {
	try {
		const rows = await db.execute<{ total: number }>(sql`
			${rankedCte(filters, meId)}
			select count(*)::int as total from agg
		`);
		return rows[0]?.total ?? 0;
	} catch (error) {
		throw mapLeaderboardError(error, 'read');
	}
}

/**
 * Posición del propio piloto dentro del ranking completo (no de la
 * página): es lo que permite pintar "vas el 7º" aunque la ventana
 * pedida sea otra. Sin partidas que compute → `null`.
 */
/**
 * EN: Returns the requesting pilot position in the full ranking, or null without matches.
 * ES: Devuelve la posición del piloto que pide en el ranking completo, o null sin partidas.
 * @param db EN: Database handle. / ES: Conexión a la base de datos.
 * @param meId EN: Requesting pilot id. / ES: Id del piloto que pide.
 * @param filters EN: Resolved metric, mode, dates and scope. / ES: Métrica, modo, fechas y ámbito resueltos.
 * @returns EN: Own raw position when the pilot has matches, or null without matches. / ES: Posición propia en crudo cuando el piloto tiene partidas, o null sin partidas.
 */
export async function findMyPosition(
	db: Db,
	meId: string,
	filters: LeaderboardFilters,
): Promise<LeaderboardPositionRow | null> {
	try {
		const rows = await db.execute<LeaderboardPositionRow>(sql`
			${rankedCte(filters, meId)}
			select r.rank, r.value, r.matches_played as "matchesPlayed"
			from ranked r
			where r.user_id = ${meId}::uuid
		`);
		return rows[0] ?? null;
	} catch (error) {
		throw mapLeaderboardError(error, 'read');
	}
}

/** Traduce un error de Postgres al formato de la API. */
/**
 * EN: Translates a database error into the API format.
 * ES: Traduce un error de base de datos al formato de la API.
 * @param error EN: Original caught error. / ES: Error original capturado.
 * @param operation EN: Operation being performed. / ES: Operación que se realizaba.
 * @returns EN: Same error when already an ApiError, otherwise a mapped database error. / ES: El mismo error si ya es ApiError, si no un error de base de datos mapeado.
 */
export function mapLeaderboardError(
	error: unknown,
	operation: 'read' | 'write',
): ApiError {
	if (error instanceof ApiError) return error;
	return mapDatabaseError(error, {
		label: 'Leaderboard',
		operation,
		message: 'Leaderboard is unavailable',
	});
}
