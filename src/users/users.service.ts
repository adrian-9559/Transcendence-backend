import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import {
	fetchAuthUser,
	toPublicPilot,
	toPublicUser,
} from '../auth/auth.service';
import { getSupabaseAdminClient } from '../supabase/supabase.client';
import { withAdminDb } from '../database/client';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import {
	emptyProfileView,
	findProfilesMany,
	type ProfileView,
} from '../profiles/profiles.repository';
import type {
	PublicUser,
	User,
	UserSearchQuery,
	UserSearchResponse,
} from '../models';

/**
 * `GET /api/users?search=&limit=` — descubre usuarios por nombre o
 * email para poder añadirlos como amigos.
 *
 * Se pagina `admin.listUsers` (todas las páginas hasta reunir el
 * límite) y se filtra en memoria contra TRES textos: el
 * `user_metadata` de Auth, `profiles.name` y el email. El de perfiles
 * es imprescindible: es el nombre visible y puede diferir del de
 * Auth (quien edita su perfil pone ahí otro nombre), así que buscar
 * solo en Auth no encontraba a quien ibas a buscar por cómo se le ve
 * —la forma natural de volver a añadir a un amigo que borraste—.
 * Vale para salir del paso; si la base crece, lo correcto es buscar
 * sobre `profiles.name` con un índice trigram.
 */
const LIST_PAGE_SIZE = 100;

/**
 * EN: Searches users by name or email, excluding the requester.
 * ES: Busca usuarios por nombre o email, excluyendo al solicitante.
 * @param accessToken EN: Bearer access token of the requester. / ES: Token Bearer del solicitante.
 * @param query EN: Search text and result limit. / ES: Texto de búsqueda y límite de resultados.
 * @returns EN: Matching users. / ES: Usuarios coincidentes.
 */
export async function searchUsers(
	accessToken: string,
	query: UserSearchQuery,
): Promise<UserSearchResponse> {
	const me = await fetchAuthUser(accessToken);
	const admin = getSupabaseAdminClient();
	const needle = query.search.toLowerCase();

	// Una página de Auth por vuelta, con sus perfiles ya leídos: el
	// nombre visible (profiles.name) forma parte del texto buscable
	// y la vista hace falta igualmente para responder, así que se
	// guarda junto al usuario encontrado.
	const found: { user: SupabaseUser; view: ProfileView }[] = [];
	for (let pageNumber = 1; found.length < query.limit; pageNumber++) {
		const { data, error } = await admin.auth.admin.listUsers({
			page: pageNumber,
			perPage: LIST_PAGE_SIZE,
		});
		if (error) {
			logger.warn(`User search listing failed: ${error.message}`);
			throw ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		}

		const batch = data.users ?? [];
		if (batch.length === 0) break;

		const viewsById = await withAdminDb((db) =>
			findProfilesMany(
				db,
				batch.map((user) => user.id),
			),
		);

		for (const user of batch) {
			if (user.id === me.id) continue;
			const profileName = viewsById.get(user.id)?.name ?? '';
			const haystack =
				`${metadataName(user)} ${profileName} ${user.email ?? ''}`.toLowerCase();
			if (!haystack.includes(needle)) continue;

			found.push({
				user,
				view: viewsById.get(user.id) ?? emptyProfileView(),
			});
			if (found.length >= query.limit) break;
		}

		if (batch.length < LIST_PAGE_SIZE) break;
	}

	const users: User[] = found.map(({ user, view }) => toPublicUser(user, view));
	return { users };
}

/**
 * EN: Returns the public pilot profile without private data.
 * ES: Devuelve el perfil público del piloto sin datos privados.
 * @param accessToken EN: Bearer access token of the requester. / ES: Token Bearer del solicitante.
 * @param userId EN: Target user id. / ES: Id del usuario objetivo.
 * @returns EN: Public profile of the pilot. / ES: Perfil público del piloto.
 */
export async function getPublicPilot(
	accessToken: string,
	userId: string,
): Promise<PublicUser> {
	await fetchAuthUser(accessToken);
	const admin = getSupabaseAdminClient();
	const { data, error } = await admin.auth.admin.getUserById(userId);
	if (error || !data.user) {
		logger.warn(`Public profile target not found: ${userId}`);
		throw ApiError.notFound('User not found');
	}
	const viewsById = await withAdminDb((db) => findProfilesMany(db, [userId]));
	return toPublicPilot(data.user, viewsById.get(userId) ?? emptyProfileView());
}

/**
 * EN: Reads the display names from auth metadata (name and full_name, the latter from OAuth providers).
 * ES: Lee los nombres visibles de los metadatos de auth (name y full_name, este último de proveedores OAuth).
 * @param user EN: Auth user carrying user_metadata. / ES: Usuario de auth con user_metadata.
 * @returns EN: Display names or empty string. / ES: Nombres visibles o cadena vacía.
 */
function metadataName(user: { user_metadata: unknown }): string {
	const metadata = user.user_metadata as Record<string, unknown> | null;
	const parts = [metadata?.name, metadata?.full_name].filter(
		(part): part is string => typeof part === 'string' && part.length > 0,
	);
	return parts.join(' ');
}
