import { z } from 'zod';

/**
 * Logros y partidas (`achievements`, `achievement_progress`, `matches`).
 *
 * El catálogo vive en la base de datos: la única fuente de los
 * umbrales. La web guarda una copia de respaldo para enseñar ceros si
 * la ruta no contesta, pero cuando `GET /api/achievements` responde
 * manda la tabla.
 */

export const achievementScopeSchema = z.enum(['global', 'match']);
export type AchievementScope = z.infer<typeof achievementScopeSchema>;

export const achievementModeSchema = z.enum(['landing', 'race']);
export type AchievementMode = z.infer<typeof achievementModeSchema>;

/** Modo de una partida registrada. Gemelo del CHECK `matches_mode_check`. */
export const matchModeSchema = z.enum(['landing', 'race']);
export type MatchMode = z.infer<typeof matchModeSchema>;

/** Cómo acabó una partida. Gemelo del CHECK `matches_outcome_check`. */
export const matchOutcomeSchema = z.enum(['landed', 'hard', 'crash']);
export type MatchOutcome = z.infer<typeof matchOutcomeSchema>;

const nonNegative = z.number().finite().nonnegative();
const nonNegativeInt = z.number().int().nonnegative();

/**
 * Body de `POST /api/matches`. Los campos ausentes cuentan como 0 (una
 * carrera no mueve terreno y un aterrizaje no destruye asteroides); solo
 * `mode` es obligatorio y decide qué contadores se mezclan. `timeMs` no
 * desbloquea nada, pero se registra con la partida.
 */
export const recordMatchSchema = z
	.object({
		mode: matchModeSchema,
		score: nonNegative.default(0),
		maxSpeed: nonNegative.default(0),
		avgSpeed: nonNegative.default(0),
		distance: nonNegative.default(0),
		terrainTons: nonNegative.default(0),
		asteroidsDestroyed: nonNegativeInt.default(0),
		playerHits: nonNegativeInt.default(0),
		hitAllPlayers: z.boolean().default(false),
		// Combustible medido en la partida. No desbloquea nada: se
		// guarda para poder rankear por él en el leaderboard.
		fuel: nonNegative.default(0),
		timeMs: z.number().finite().positive(),
		// Cómo acabó. Opcional: el juego de ahora no lo manda (lo apunta
		// la web después con `PATCH /api/matches/:id/outcome`).
		outcome: matchOutcomeSchema.optional(),
	})
	.strict();

export type RecordMatchRequest = z.infer<typeof recordMatchSchema>;

/** Un logro del catálogo con el progreso del piloto encima. */
export interface AchievementWithProgress {
	code: string;
	title: string;
	description: string;
	tiers: number[];
	unit: string;
	scope: AchievementScope;
	mode: AchievementMode | null;
	metric: string;
	/** Progreso acumulado o mejor marca; `0` si aún no hay fila. */
	value: number;
	/** ISO de la última actualización; ausente si no hay fila. */
	updatedAt?: string;
}

export interface AchievementsListResponse {
	achievements: AchievementWithProgress[];
	/** Piloto dueño del progreso cuando se pide `?userId=` ajeno. */
	pilot?: { id: string; name: string | null };
}

/** Un nivel recién desbloqueado: `tier` es 1-based (posición en `tiers`). */
export interface UnlockedTier {
	code: string;
	tier: number;
}

export interface RecordedMatch {
	id: string;
	recordedAt: string;
}

export interface RecordMatchResponse {
	match: RecordedMatch;
	unlocked: UnlockedTier[];
}
