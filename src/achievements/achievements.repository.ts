import { asc, eq } from 'drizzle-orm';
import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import { achievementProgress, achievements } from '../database/schema';
import type { Db } from '../database/client';
import { achievementModeSchema, achievementScopeSchema } from '../models';

/**
 * Acceso al catálogo (`achievements`) y al progreso (`achievement_progress`).
 *
 * El catálogo es de solo lectura para el rol `authenticated` (lo impone
 * la RLS): los logros nuevos entran con `INSERT` desde una migración o
 * desde SQL, nunca desde la API.
 */

/** Fila del catálogo ya saneada para el contrato público. */
export interface AchievementRow {
	code: string;
	title: string;
	description: string;
	tiers: number[];
	unit: string;
	scope: 'global' | 'match';
	mode: 'landing' | 'race' | null;
	metric: string;
}

/** Progreso de un piloto: valor numérico y última actualización. */
export interface ProgressRow {
	value: number;
	updatedAt: string;
}

/**
 * Catálogo activo ordenado por `code` (`ACH-001`…`ACH-009`). El orden en
 * pantalla sale del código, así que no hay columna de orden.
 */
export async function listActiveCatalog(db: Db): Promise<AchievementRow[]> {
	try {
		const rows = await db
			.select({
				code: achievements.code,
				title: achievements.title,
				description: achievements.description,
				tiers: achievements.tiers,
				unit: achievements.unit,
				scope: achievements.scope,
				mode: achievements.mode,
				metric: achievements.metric,
			})
			.from(achievements)
			.where(eq(achievements.active, true))
			.orderBy(asc(achievements.code));
		const catalog: AchievementRow[] = [];
		for (const row of rows) {
			const parsed = toAchievementRow(row);
			if (parsed) catalog.push(parsed);
		}
		return catalog;
	} catch (error) {
		throw mapAchievementsError(error, 'read');
	}
}

/**
 * Progreso del piloto por `code`. Sin fila no hay progreso: quien llama
 * lee `0` y omite `updatedAt`.
 */
export async function findProgressForUser(
	db: Db,
	userId: string,
): Promise<Map<string, ProgressRow>> {
	try {
		const rows = await db
			.select({
				code: achievementProgress.code,
				value: achievementProgress.value,
				updatedAt: achievementProgress.updatedAt,
			})
			.from(achievementProgress)
			.where(eq(achievementProgress.userId, userId));
		const progress = new Map<string, ProgressRow>();
		for (const row of rows) {
			const value = Number(row.value);
			if (!Number.isFinite(value) || value < 0) continue;
			progress.set(row.code, {
				value,
				updatedAt: row.updatedAt.toISOString(),
			});
		}
		return progress;
	} catch (error) {
		throw mapAchievementsError(error, 'read');
	}
}

/**
 * Guarda el progreso (crea la fila si no existe). Solo se llama cuando
 * el valor sube: los de `scope='match'` nunca bajan y los globales son
 * un acumulado.
 */
export async function upsertProgress(
	db: Db,
	userId: string,
	code: string,
	value: number,
): Promise<void> {
	try {
		await db
			.insert(achievementProgress)
			.values({ userId, code, value: String(value), updatedAt: new Date() })
			.onConflictDoUpdate({
				target: [achievementProgress.userId, achievementProgress.code],
				set: { value: String(value), updatedAt: new Date() },
			});
	} catch (error) {
		throw mapAchievementsError(error, 'write');
	}
}

/**
 * Sanea una fila del catálogo. Aunque los CHECK lo garantizan, un valor
 * insertado a mano nunca debe romper la API: la fila que no sea
 * pintable se descarta aquí (la web hace lo mismo por su lado).
 */
function toAchievementRow(row: {
	code: string;
	title: string;
	description: string;
	tiers: unknown;
	unit: string;
	scope: string;
	mode: string | null;
	metric: string;
}): AchievementRow | null {
	if (!row.code || !row.title) return null;
	const scope = achievementScopeSchema.safeParse(row.scope);
	if (!scope.success) return null;
	const mode =
		row.mode === null
			? { success: true as const, data: null }
			: achievementModeSchema.safeParse(row.mode);
	if (!mode.success) return null;
	const tiers = toTiers(row.tiers);
	if (!tiers) return null;
	return {
		code: row.code,
		title: row.title,
		description: row.description,
		tiers,
		unit: row.unit,
		scope: scope.data,
		mode: mode.data,
		metric: row.metric,
	};
}

/**
 * `tiers` de `jsonb` a `number[]` de menor a mayor. Vacío o con valores
 * no numéricos → fila descartada.
 */
function toTiers(value: unknown): number[] | null {
	if (!Array.isArray(value)) return null;
	const tiers: number[] = [];
	for (const tier of value) {
		if (typeof tier !== 'number' || !Number.isFinite(tier) || tier < 0) {
			return null;
		}
		tiers.push(tier);
	}
	if (tiers.length === 0) return null;
	tiers.sort((a, b) => a - b);
	return tiers;
}

/** Traduce un error de Postgres al formato de la API. */
export function mapAchievementsError(
	error: unknown,
	operation: 'read' | 'write',
): ApiError {
	if (error instanceof ApiError) return error;
	return mapDatabaseError(error, {
		label: 'Achievements',
		operation,
		message: 'Achievements are unavailable',
	});
}
