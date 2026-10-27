import { fetchAuthUser } from '../auth/auth.service';
import { withUserDb } from '../database/client';
import type {
	AchievementsListResponse,
	AchievementWithProgress,
} from '../models';
import {
	findProgressForUser,
	listActiveCatalog,
} from './achievements.repository';

/**
 * `GET /api/achievements` — catálogo activo con el progreso encima.
 *
 * La respuesta lleva el catálogo **entero** aunque el piloto no tenga
 * nada (con `value: 0`): eso permite a la web pintar sin su copia local
 * y hace que un logro nuevo aparezca sin desplegar nada.
 */
export async function listAchievements(
	accessToken: string,
): Promise<AchievementsListResponse> {
	const me = await fetchAuthUser(accessToken);
	const achievements = await withUserDb(me.id, async (db) => {
		const [catalog, progress] = await Promise.all([
			listActiveCatalog(db),
			findProgressForUser(db, me.id),
		]);
		return catalog.map((entry): AchievementWithProgress => {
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
		});
	});
	return { achievements };
}
