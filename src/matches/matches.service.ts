import { fetchAuthUser } from '../auth/auth.service';
import { withUserDb } from '../database/client';
import type {
	RecordMatchRequest,
	RecordMatchResponse,
	UnlockedTier,
} from '../models';
import {
	findProgressForUser,
	listActiveCatalog,
	upsertProgress,
	type AchievementRow,
} from '../achievements/achievements.repository';
import { findProfile, setLevel } from '../profiles/profiles.repository';
import { insertMatch } from './matches.repository';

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
export async function recordMatch(
	accessToken: string,
	input: RecordMatchRequest,
): Promise<RecordMatchResponse> {
	const me = await fetchAuthUser(accessToken);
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
			// Sin subida no hay escritura ni desbloqueo: la tabla no
			// guarda filas de ceros y `updated_at` no se toca en falso.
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
