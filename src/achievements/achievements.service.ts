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
/**
 * EN: Returns the active catalog with the pilot progress on top.
 * ES: Devuelve el catálogo activo con el progreso del piloto encima.
 * @param accessToken EN: Bearer access token of the pilot. / ES: Token de acceso del piloto.
 * @returns EN: Catalog entries with value and updatedAt when present. / ES: Entradas del catálogo con valor y updatedAt cuando existe.
 */
export async function listAchievements(
	accessToken: string,
): Promise<AchievementsListResponse> {
	const me = await fetchAuthUser(accessToken);
	/**
	 * EN: Loads catalog and progress in one user transaction.
	 * ES: Carga catálogo y progreso en una transacción de usuario.
	 * @param db EN: Scoped user database handle. / ES: Conexión a la base de datos del usuario.
	 * @returns EN: Catalog entries with the pilot progress. / ES: Entradas del catálogo con el progreso del piloto.
	 */
	const achievements = await withUserDb(me.id, async (db) => {
		const [catalog, progress] = await Promise.all([
			listActiveCatalog(db),
			findProgressForUser(db, me.id),
		]);
		return catalog.map(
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
	});
	return { achievements };
}
