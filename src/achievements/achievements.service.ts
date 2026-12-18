import { fetchAuthUser } from '../auth/auth.service';
import { withUserDb } from '../database/client';
import type {
	AchievementsListResponse,
	AchievementWithProgress,
} from '../models';
import {
	findProgressForUser,
	incrementProgress,
	listActiveCatalog,
	upsertProgress,
} from './achievements.repository';
import { findProfile } from '../profiles/profiles.repository';

/**
 * `GET /api/achievements` — catálogo activo con el progreso encima.
 *
 * La respuesta lleva el catálogo **entero** aunque el piloto no tenga
 * nada (con `value: 0`): eso permite a la web pintar sin su copia local
 * y hace que un logro nuevo aparezca sin desplegar nada.
 */
/**
 * EN: Returns the active catalog with the pilot progress on top.
 * ES: Devuelve el catálogo activo con el progreso del piloto encima.
 * @param accessToken EN: Bearer access token of the pilot. / ES: Token de acceso del piloto.
 * @returns EN: Catalog entries with value and updatedAt when present. / ES: Entradas del catálogo con valor y updatedAt cuando existe.
 */
export async function listAchievements(
	accessToken: string,
	targetUserId?: string,
): Promise<AchievementsListResponse> {
	const me = await fetchAuthUser(accessToken);
	const targetId = targetUserId ?? me.id;
	/**
	 * EN: Loads catalog and progress in one user transaction.
	 * ES: Carga catálogo y progreso en una transacción de usuario.
	 * @param db EN: Scoped user database handle. / ES: Conexión a la base de datos del usuario.
	 * @returns EN: Catalog entries with the pilot progress. / ES: Entradas del catálogo con el progreso del piloto.
	 */
	const result = await withUserDb(targetId, async (db) => {
		const [catalog, progress] = await Promise.all([
			listActiveCatalog(db),
			findProgressForUser(db, targetId),
		]);
		const achievements = catalog.map(
			/**
			 * EN: Merges one catalog entry with the pilot progress.
			 * ES: Combina una entrada del catálogo con el progreso del piloto.
			 * @param entry EN: Catalog row to merge. / ES: Fila del catálogo a combinar.
			 * @returns EN: Public entry with the stored value, or 0 without a row; updatedAt only when a row exists. / ES: Entrada pública con el valor guardado, o 0 sin fila; updatedAt solo cuando existe fila.
			 */
			(entry): AchievementWithProgress => {
				const row = progress.get(entry.code);
				return {
					code: entry.code,
					title: entry.title,
					description: entry.description,
					tiers: entry.tiers,
					unit: entry.unit,
					scope: entry.scope,
					mode: entry.mode,
					metric: entry.metric,
					value: row?.value ?? 0,
					...(row ? { updatedAt: row.updatedAt } : {}),
				};
			},
		);
		const pilot =
			targetId === me.id
				? undefined
				: await findProfile(db, targetId).then((view) => ({
						id: targetId,
						name: view.name,
					}));
		return { achievements, pilot };
	});
	return {
		achievements: result.achievements,
		...(result.pilot ? { pilot: result.pilot } : {}),
	};
}

/** Métricas que alimenta el árbitro de carrera (no `POST /api/matches`). */
export type RaceProgressMetric =
	| 'racePlayed'
	| 'raceWins'
	| 'raceDraws'
	| 'raceCleanLandings'
	| 'raceHits';

/** Un nivel recién desbloqueado por la carrera, con su título para la web. */
export interface RaceUnlock {
	code: string;
	tier: number;
	title: string;
}

/**
 * EN: Counts reached tiers for a progress value (same rule as matches).
 * ES: Cuenta los niveles alcanzados con un valor (misma regla que en matches).
 * @param value EN: Current progress value. / ES: Valor actual de progreso.
 * @param tiers EN: Ascending thresholds. / ES: Umbrales ascendentes.
 * @returns EN: Number of reached tiers. / ES: Número de niveles alcanzados.
 */
function reachedTiers(value: number, tiers: number[]): number {
	let reached = 0;
	for (const tier of tiers) {
		if (value >= tier) reached += 1;
		else break;
	}
	return reached;
}

/**
 * EN: Adds one race result to the pilot progress and returns new unlocks.
 *     Race metrics never arrive in `POST /api/matches` (the WebSocket
 *     arbiter decides them when the room closes), so they bypass
 *     `contributionFor`: only global catalog entries with that metric
 *     (ACH-010…013) are summed here, like match globals.
 * ES: Suma un resultado de carrera al progreso del piloto y devuelve lo desbloqueado.
 *     Las métricas de carrera no viajan en `POST /api/matches` (las decide
 *     el árbitro del WebSocket al cerrar la sala), así que no pasan por
 *     `contributionFor`: aquí solo cuentan las entradas del catálogo con
 *     `scope='global'` y esa `metric` (ACH-010…013), sumadas como los
 *     globales de una partida.
 * @param userId EN: Pilot user id (never a guest). / ES: Id del piloto (nunca invitado).
 * @param deltas EN: Metric increments of this race. / ES: Incrementos de métrica de esta carrera.
 * @returns EN: Tiers unlocked by this call, with titles. / ES: Niveles desbloqueados con esta llamada, con títulos.
 */
export async function recordRaceProgress(
	userId: string,
	deltas: Partial<Record<RaceProgressMetric, number>>,
): Promise<RaceUnlock[]> {
	return withUserDb(userId, async (db) => {
		const [catalog, progress] = await Promise.all([
			listActiveCatalog(db),
			findProgressForUser(db, userId),
		]);
		const unlocked: RaceUnlock[] = [];
		for (const entry of catalog) {
			if (entry.scope !== 'global') continue;
			const delta = deltas[entry.metric as RaceProgressMetric];
			if (delta === undefined || delta <= 0) continue;
			const previous = progress.get(entry.code)?.value ?? 0;
			const next = previous + delta;
			// Suma atómica en BD: dos fines solapados no se pisan el valor
			// (el tier de este cálculo puede quedarse corto en ese caso
			// extremo, pero el progreso nunca retrocede).
			await incrementProgress(db, userId, entry.code, delta);
			if (reachedTiers(next, entry.tiers) > reachedTiers(previous, entry.tiers)) {
				unlocked.push({
					code: entry.code,
					tier: reachedTiers(next, entry.tiers),
					title: entry.title,
				});
			}
		}
		unlocked.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
		return unlocked;
	});
}
