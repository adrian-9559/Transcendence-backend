import { z } from 'zod';
import {
	matchOutcomeSchema,
	type MatchMode,
	type MatchOutcome,
} from './achievement.model';

/**
 * Historial de partidas del piloto (`GET /api/matches`) y el resultado
 * de una partida (`PATCH /api/matches/:id/outcome`).
 */

/** Query de `GET /api/matches`: paginación, de la más nueva a la más vieja. */
export const matchHistoryQuerySchema = z.object({
	limit: z.coerce.number().int().min(1).max(50).default(10),
	offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type MatchHistoryQuery = z.infer<typeof matchHistoryQuerySchema>;

/** `:id` de `PATCH /api/matches/:id/outcome`. */
export const matchIdParamsSchema = z.object({
	id: z.string().uuid('id must be a valid UUID'),
});

/** Body de `PATCH /api/matches/:id/outcome`. */
export const setMatchOutcomeSchema = z
	.object({ outcome: matchOutcomeSchema })
	.strict();
export type SetMatchOutcomeRequest = z.infer<typeof setMatchOutcomeSchema>;

/** Una partida del historial. */
export interface MatchHistoryEntry {
	id: string;
	mode: MatchMode;
	score: number;
	timeMs: number;
	/** `null` en partidas sin resultado apuntado (las de antes). */
	outcome: MatchOutcome | null;
	recordedAt: string;
}

export interface MatchHistoryResponse {
	entries: MatchHistoryEntry[];
	/** Partidas del piloto en total, no solo las de esta página. */
	total: number;
	/** Partidas que acabaron en aterrizaje limpio (`outcome = 'landed'`). */
	landed: number;
	/** Mejor puntuación en una sola partida; `null` sin partidas. */
	best: number | null;
	limit: number;
	offset: number;
}

export interface SetMatchOutcomeResponse {
	match: { id: string; outcome: MatchOutcome };
}
