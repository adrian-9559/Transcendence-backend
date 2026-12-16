import { fetchAuthUser } from '../auth/auth.service';
import { ApiError } from '../common/http/api-error';
import { withAdminDb, withUserDb } from '../database/client';
import type {
	MatchHistoryQuery,
	MatchHistoryResponse,
	RecordMatchRequest,
	RecordMatchResponse,
	SetMatchOutcomeRequest,
	SetMatchOutcomeResponse,
	UnlockedTier,
} from '../models';
import {
	findProgressForUser,
	listActiveCatalog,
	upsertProgress,
	type AchievementRow,
} from '../achievements/achievements.repository';
import { findProfile, setLevel } from '../profiles/profiles.repository';
import {
	insertMatch,
	listMatches,
	setMatchOutcome,
	summarizeMatches,
} from './matches.repository';

/**
 * Umbrales de `totalScore` por nivel (posición 0 = nivel 1). Fuente
 * única y ajustable sin migración: subir de nivel solo reordena la
 * próxima respuesta de perfil. Se evalúan en `recordMatch`, que es el
 * único que mueve `totalScore`.
 */
export const LEVEL_THRESHOLDS = [
	0, 100_000, 300_000, 750_000, 1_500_000, 3_000_000,
];

/**
 * Nivel para un `totalScore`: 1 + nº de umbrales (desde el segundo)
 * cumplidos. Siempre >= 1.
 */
/**
 * EN: Returns the level for a total score.
 * ES: Devuelve el nivel para una puntuación total.
 * @param totalScore EN: Accumulated total score. / ES: Puntuación total acumulada.
 * @returns EN: Level starting at 1. / ES: Nivel empezando en 1.
 */
export function levelForTotalScore(totalScore: number): number {
	let level = 1;
	for (let i = 1; i < LEVEL_THRESHOLDS.length; i++) {
		if (totalScore >= LEVEL_THRESHOLDS[i]) level = i + 1;
		else break;
	}
	return level;
}

/**
 * `POST /api/matches` — registra la partida y actualiza el progreso.
 *
 * Cómo se calcula, por `scope` del catálogo (leído de la tabla, no del
 * código):
 *
 * - `global` → acumulado de siempre: suma (`distance`, `terrainTons`,
 *   `playerHits`, `totalScore` desde `score`), salvo `maxSpeed`, que se
 *   queda con el mayor.
 * - `match` → mejor marca en una sola partida: solo sube, nunca baja, y
 *   solo cuenta si el `mode` de la partida encaja con el del logro
 *   (`null` = ambos modos).
 *
 * Un logro nuevo es un `INSERT` sin tocar este archivo mientras use una
 * `metric` conocida; una `metric` desconocida se ignora (el logro sigue
 * listándose en el catálogo con su valor).
 */

/** Métricas globales que guardan el máximo en vez de sumar. */
const MAX_GLOBAL_METRICS = new Set(['maxSpeed']);

/** Aporte de la partida al logro, o null si esta partida no le cuenta. */
/**
 * EN: Returns this match contribution for an achievement, or null when the mode does not apply.
 * ES: Devuelve el aporte de esta partida a un logro, o null cuando el modo no aplica.
 * @param entry EN: Catalog row with metric and mode. / ES: Fila del catálogo con métrica y modo.
 * @param input EN: Validated match payload. / ES: Datos validados de la partida.
 * @returns EN: Match value for the metric; null when the mode does not apply or the metric is unknown. / ES: Valor de la partida para la métrica; null cuando el modo no aplica o la métrica es desconocida.
 */
function contributionFor(
	entry: AchievementRow,
	input: RecordMatchRequest,
): number | null {
	if (entry.mode !== null && entry.mode !== input.mode) return null;
	switch (entry.metric) {
		case 'maxSpeed':
			return input.maxSpeed;
		case 'avgSpeed':
			return input.avgSpeed;
		case 'asteroidsDestroyed':
			return input.asteroidsDestroyed;
		case 'distance':
			return input.distance;
		case 'terrainTons':
			return input.terrainTons;
		case 'hitAllPlayers':
			return input.hitAllPlayers ? 1 : 0;
		case 'playerHits':
			return input.playerHits;
		case 'score':
			return input.score;
		case 'totalScore':
			return input.score;
		default:
			return null;
	}
}

/** Niveles alcanzados con ese valor: posición del mayor umbral cumplido. */
/**
 * EN: Counts how many tiers a value reaches.
 * ES: Cuenta cuántos niveles alcanza un valor.
 * @param value EN: Current progress value. / ES: Valor actual de progreso.
 * @param tiers EN: Ascending tier thresholds. / ES: Umbrales ascendentes de nivel.
 * @returns EN: Number of reached tiers. / ES: Número de niveles alcanzados.
 */
function tierIndex(value: number, tiers: number[]): number {
	let reached = 0;
	for (const tier of tiers) {
		if (value >= tier) reached += 1;
		else break;
	}
	return reached;
}

/**
 * Registra la partida, suma los globales, compara con los `tiers` de la
 * tabla y responde con lo desbloqueado **en esta llamada**. Además
 * recalcula el nivel desde el `totalScore` nuevo y lo persiste si sube:
 * es la única vía por la que el nivel cambia (el cliente nunca lo
 * envía).
 */
/**
 * EN: Records the match, accumulates progress and returns the unlocks of this call.
 * ES: Registra la partida, acumula el progreso y devuelve los desbloqueos de esta llamada.
 * @param accessToken EN: Bearer access token of the pilot. / ES: Token de acceso del piloto.
 * @param input EN: Validated match payload. / ES: Datos validados de la partida.
 * @returns EN: Recorded match id, date and tiers unlocked in this call. / ES: Id y fecha de la partida registrada y niveles desbloqueados en esta llamada.
 */
export async function recordMatch(
	accessToken: string,
	input: RecordMatchRequest,
): Promise<RecordMatchResponse> {
	const me = await fetchAuthUser(accessToken);
	/**
	 * EN: Applies catalog progress and level update in one user transaction.
	 * ES: Aplica el progreso del catálogo y la subida de nivel en una transacción de usuario.
	 * @param db EN: Scoped user database handle. / ES: Conexión a la base de datos del usuario.
	 * @returns EN: Match receipt with unlocks. / ES: Recibo de la partida con desbloqueos.
	 */
	return withUserDb(me.id, async (db) => {
		const [catalog, progress] = await Promise.all([
			listActiveCatalog(db),
			findProgressForUser(db, me.id),
		]);
		const recorded = await insertMatch(db, me.id, input);

		const unlocked: UnlockedTier[] = [];
		let totalScore: number | null = null;
		for (const entry of catalog) {
			const contribution = contributionFor(entry, input);
			if (contribution === null) continue;
			const previous = progress.get(entry.code)?.value ?? 0;
			const next =
				entry.scope === 'match' || MAX_GLOBAL_METRICS.has(entry.metric)
					? Math.max(previous, contribution)
					: previous + contribution;
			if (next === previous) continue;
			await upsertProgress(db, me.id, entry.code, next);
			if (entry.metric === 'totalScore') totalScore = next;
			if (tierIndex(next, entry.tiers) > tierIndex(previous, entry.tiers)) {
				unlocked.push({ code: entry.code, tier: tierIndex(next, entry.tiers) });
			}
		}
		if (totalScore !== null) {
			const level = levelForTotalScore(totalScore);
			const view = await findProfile(db, me.id);
			if (level > view.level) await setLevel(db, me.id, level);
		}
		unlocked.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

		return {
			match: { id: recorded.id, recordedAt: recorded.recordedAt },
			unlocked,
		};
	});
}

/**
 * `GET /api/matches` — el historial del propio piloto, de la más nueva a
 * la más vieja, con el total y su mejor puntuación en una sola partida.
 * Con el rol del usuario: la RLS (`matches_select_own`) ya lo deja en
 * sus partidas.
 */
/**
 * EN: Lists the bearer own match history with total and best score.
 * ES: Lista el historial del portador con el total y la mejor puntuación.
 * @param accessToken EN: Bearer access token of the pilot. / ES: Token de acceso del piloto.
 * @param query EN: Validated pagination. / ES: Paginación validada.
 * @returns EN: One page of matches plus total and best. / ES: Una página de partidas más el total y la mejor.
 */
export async function listMyMatches(
	accessToken: string,
	query: MatchHistoryQuery,
): Promise<MatchHistoryResponse> {
	const me = await fetchAuthUser(accessToken);
	return withUserDb(me.id, async (db) => {
		const [entries, summary] = await Promise.all([
			listMatches(db, me.id, query.limit, query.offset),
			summarizeMatches(db, me.id),
		]);
		return {
			entries,
			total: summary.total,
			landed: summary.landed,
			best: summary.best,
			limit: query.limit,
			offset: query.offset,
		};
	});
}

/**
 * `PATCH /api/matches/:id/outcome` — apunta cómo acabó una partida. El
 * juego no lo manda en el POST: lo sabe la web al acabar (evento
 * `moonlander:match-result`) y lo apunta con el id que le llega en
 * `moonlander:match-saved`. Con `service_role` porque la RLS no tiene
 * política de update; el repositorio limita el cambio a las partidas
 * del propio piloto y a una sola vez.
 */
/**
 * EN: Sets how the bearer own match ended.
 * ES: Apunta cómo acabó una partida del portador.
 * @param accessToken EN: Bearer access token of the pilot. / ES: Token de acceso del piloto.
 * @param matchId EN: Match id. / ES: Id de la partida.
 * @param input EN: Validated outcome. / ES: Resultado validado.
 * @returns EN: The match id and its outcome. / ES: El id de la partida y su resultado.
 */
export async function setMyMatchOutcome(
	accessToken: string,
	matchId: string,
	input: SetMatchOutcomeRequest,
): Promise<SetMatchOutcomeResponse> {
	const me = await fetchAuthUser(accessToken);
	const result = await withAdminDb((db) =>
		setMatchOutcome(db, me.id, matchId, input.outcome),
	);
	if (result === 'missing') throw ApiError.notFound('Match not found');
	if (result === 'conflict') {
		throw ApiError.conflict('That match already has an outcome');
	}
	return { match: { id: matchId, outcome: input.outcome } };
}
