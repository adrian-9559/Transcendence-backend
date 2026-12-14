import { z } from 'zod';
import type { Avatar } from './settings.model';

/**
 * Modelo del leaderboard (`GET /api/leaderboard`).
 *
 * El ranking se calcula **en vivo** sobre la tabla `matches`: no hay
 * tabla resumen que mantener ni copia que se desvíe. Por eso aquí solo
 * vive el contrato (query de entrada y forma de la salida); la
 * agregación está en `leaderboard.repository.ts`.
 *
 * La guía completa —qué mandar al registrar una partida y cómo leer
 * cada filtro— está en [docs/LEADERBOARD.md](../../docs/LEADERBOARD.md).
 */

/**
 * Métricas por las que se puede ordenar. Cada una trae su regla de
 * agregación en `leaderboard.repository.ts` (`AGGREGATIONS`): sumas,
 * máximos o recuento. Añadir una métrica es tocar los dos sitios a la
 * vez y el enum de aquí.
 */
export const LEADERBOARD_METRICS = [
	/** Puntuación acumulada (suma de `score`). Es el `totalScore`. */
	'score',
	/** Mejor puntuación de una sola partida (máximo de `score`). */
	'bestScore',
	/** Distancia total recorrida. */
	'distance',
	/** Toneladas de terreno destruidas (suma). */
	'terrainTons',
	/** Golpes a jugadores (suma). */
	'playerHits',
	/** Asteroides destruidos (suma). */
	'asteroidsDestroyed',
	/** Velocidad punta más alta de todas las partidas. */
	'maxSpeed',
	/** Mejor velocidad media de una sola partida. */
	'avgSpeed',
	/** Combustible (suma de lo enviado en cada partida). */
	'fuel',
	/** Tiempo total de juego en milisegundos (suma). */
	'timeMs',
	/** Número de partidas registradas. */
	'matchesPlayed',
] as const;

export const leaderboardMetricSchema = z.enum(LEADERBOARD_METRICS);
export type LeaderboardMetric = z.infer<typeof leaderboardMetricSchema>;

/** Modos que acepta el filtro `mode`: todos o uno concreto. */
export const LEADERBOARD_MODES = ['all', 'landing', 'race'] as const;
export const leaderboardModeSchema = z.enum(LEADERBOARD_MODES);
export type LeaderboardMode = z.infer<typeof leaderboardModeSchema>;

/**
 * Ventana temporal del filtro `period`. Los tres primeros son ventanas
 * **rodantes** contadas desde ahora (24 h, 7 y 30 días), no días
 * naturales: así una petición a las 23:59 y otra a las 00:01 no
 * cambian de significado. `all` es desde siempre.
 */
export const LEADERBOARD_PERIODS = ['all', 'day', 'week', 'month'] as const;
export const leaderboardPeriodSchema = z.enum(LEADERBOARD_PERIODS);
export type LeaderboardPeriod = z.infer<typeof leaderboardPeriodSchema>;

/** Con quién se compara: con todos los pilotos o con mis amigos. */
export const LEADERBOARD_SCOPES = ['all', 'friends'] as const;
export const leaderboardScopeSchema = z.enum(LEADERBOARD_SCOPES);
export type LeaderboardScope = z.infer<typeof leaderboardScopeSchema>;

/**
 * Fecha de `from` / `to`: acepta día (`2026-12-01`) o instante ISO
 * completo (`2026-12-01T10:00:00Z`, con o sin offset). Se valida aquí
 * para que una fecha mal escrita sea 400 con detalle de campo y no un
 * `Invalid Date` silencioso dentro de la consulta.
 */
const isoInput = z
	.string()
	.trim()
	.refine(
		/**
		 * EN: Accepts only non-empty strings parseable as a date.
		 * ES: Acepta solo cadenas no vacías interpretables como fecha.
		 * @param value EN: Candidate value. / ES: Valor candidato.
		 * @returns EN: True when the value parses as a date. / ES: Verdadero cuando el valor se interpreta como fecha.
		 */
		(value) => value !== '' && !Number.isNaN(Date.parse(value)),
		'must be an ISO date (YYYY-MM-DD) or ISO datetime',
	);

/**
 * Query de `GET /api/leaderboard`. Todos los filtros son opcionales y
 * combinables; los que no se mandan usan su valor por defecto, así que
 * `GET /api/leaderboard` sin query ya devuelve el ranking completo.
 *
 * `from` / `to` y `period` son excluyentes (400 si se mezclan): las
 * ventanas rodantes no tienen sentido junto a un rango explícito.
 */
export const leaderboardQuerySchema = z
	.object({
		metric: leaderboardMetricSchema.default('score'),
		mode: leaderboardModeSchema.default('all'),
		period: leaderboardPeriodSchema.default('all'),
		from: isoInput.optional(),
		to: isoInput.optional(),
		scope: leaderboardScopeSchema.default('all'),
		limit: z.coerce.number().int().min(1).max(100).default(50),
		offset: z.coerce.number().int().min(0).max(100_000).default(0),
	})
	.superRefine(
		/**
		 * EN: Rejects rolling periods combined with explicit ranges and inverted ranges.
		 * ES: Rechaza periodos rodantes combinados con rangos explícitos y rangos invertidos.
		 * @param query EN: Parsed query filters. / ES: Filtros ya validados de la consulta.
		 * @param ctx EN: Refinement context for issues. / ES: Contexto del refinamiento para los errores.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		(query, ctx) => {
			const hasRange = query.from !== undefined || query.to !== undefined;
			if (query.period !== 'all' && hasRange) {
				ctx.addIssue({
					code: 'custom',
					path: ['period'],
					message: 'period cannot be combined with from/to',
				});
			}
			if (query.from !== undefined && query.to !== undefined) {
				const from = Date.parse(query.from);
				const to = Date.parse(query.to);
				if (from >= to) {
					ctx.addIssue({
						code: 'custom',
						path: ['from'],
						message: 'from must be earlier than to',
					});
				}
			}
		},
	);

export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

/** Piloto tal como sale en una fila del ranking (datos públicos). */
export interface LeaderboardPilot {
	id: string;
	/** `null` en cuentas que aún no fijaron nombre visible. */
	name: string | null;
	level: number;
	avatar: Avatar | null;
	/** URL pública de la foto; `null` si usa avatar generado. */
	avatarUrl: string | null;
}

export interface LeaderboardEntry {
	/** Posición 1-based. Los empates comparten posición (1, 1, 3). */
	rank: number;
	pilot: LeaderboardPilot;
	/** Valor de la métrica ya agregado para ese piloto. */
	value: number;
	/** Partidas que han entrado en el cálculo de `value`. */
	matchesPlayed: number;
}

/** Posición del piloto que pide la página, aunque no salga en ella. */
export interface LeaderboardMe {
	rank: number;
	value: number;
	matchesPlayed: number;
}

/** Filtros ya resueltos que devuelve la respuesta (eco para pintar). */
export interface LeaderboardFilters {
	metric: LeaderboardMetric;
	mode: LeaderboardMode;
	period: LeaderboardPeriod;
	/** ISO aplicado, o `null` si no se puso rango explícito. */
	from: string | null;
	to: string | null;
	scope: LeaderboardScope;
}

export interface LeaderboardResponse {
	entries: LeaderboardEntry[];
	/** Pilotos que han entrado en el ranking con estos filtros. */
	total: number;
	limit: number;
	offset: number;
	filters: LeaderboardFilters;
	/** `null` si el piloto no tiene ninguna partida que compute. */
	me: LeaderboardMe | null;
}
