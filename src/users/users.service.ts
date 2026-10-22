import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import { fetchAuthUser, toPublicUser } from '../auth/auth.service';
import { getSupabaseAdminClient } from '../supabase/supabase.client';
import { withAdminDb } from '../database/client';
import { findSettingsMany } from '../profiles/profiles.repository';
import type {
	User,
	UserSearchQuery,
	UserSearchResponse,
	UserSettings,
} from '../models';

/**
 * `GET /api/users?search=&limit=` — descubre usuarios por nombre o
 * email para poder añadirlos como amigos.
 *
 * Parada intermedia, no la solución final: el nombre vive en el
 * `user_metadata` de Auth y PostgREST no lo expone, así que se pagina
 * `admin.listUsers` y se filtra en memoria. Vale para salir del paso;
 * si la base crece, lo correcto es un índice de búsqueda propio
 * (tabla `profiles` con columna `name` + índice trigram, por ejemplo).
 */
const LIST_PAGE_SIZE = 100;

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
	const settingsById = await withAdminDb((db) =>
		findSettingsMany(
			db,
			page.map((user) => user.id),
		),
	);
	const users: User[] = page.map((user) => {
		const settings: UserSettings = settingsById.get(user.id) ?? {
			theme: null,
			avatar: null,
		};
		return toPublicUser(user, settings);
	});
	return { users };
}

function metadataName(user: { user_metadata: unknown }): string {
	const metadata = user.user_metadata as Record<string, unknown> | null;
	return typeof metadata?.name === 'string' ? metadata.name : '';
}
