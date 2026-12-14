import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import {
	fetchAuthUser,
	toPublicPilot,
	toPublicUser,
} from '../auth/auth.service';
import { getSupabaseAdminClient } from '../supabase/supabase.client';
import { withAdminDb } from '../database/client';
import {
	emptyProfileView,
	findProfilesMany,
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
 * El nombre vive en el `user_metadata` de Auth (con copia de lectura
 * en `profiles.name`), así que se pagina `admin.listUsers` y se filtra
 * en memoria. Vale para salir del paso; si la base crece, lo correcto
 * es buscar sobre `profiles.name` con un índice trigram.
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

	const { data, error } = await admin.auth.admin.listUsers({
		page: 1,
		perPage: LIST_PAGE_SIZE,
	});
	if (error) {
		logger.warn(`User search listing failed: ${error.message}`);
		throw ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}

	const needle = query.search.toLowerCase();
	const matches = (data.users ?? []).filter((user) => {
		if (user.id === me.id) return false;
		const haystack = `${metadataName(user)} ${user.email ?? ''}`.toLowerCase();
		return haystack.includes(needle);
	});

	const page = matches.slice(0, query.limit);
	const viewsById = await withAdminDb((db) =>
		findProfilesMany(
			db,
			page.map((user) => user.id),
		),
	);
	const users: User[] = page.map((user) => {
		return toPublicUser(user, viewsById.get(user.id) ?? emptyProfileView());
	});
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
 * EN: Reads the display name from auth metadata.
 * ES: Lee el nombre visible de los metadatos de auth.
 * @param user EN: Auth user carrying user_metadata. / ES: Usuario de auth con user_metadata.
 * @returns EN: Display name or empty string. / ES: Nombre visible o cadena vacía.
 */
function metadataName(user: { user_metadata: unknown }): string {
	const metadata = user.user_metadata as Record<string, unknown> | null;
	return typeof metadata?.name === 'string' ? metadata.name : '';
}
