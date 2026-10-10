import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import {
	avatarSchema,
	themeSchema,
	type UpdateSettingsRequest,
	type UserSettings,
} from '../models';

interface ProfileRow {
	theme: string | null;
	avatar_shape: string | null;
	avatar_eyes: string | null;
}

/**
 * Acceso a la tabla `profiles` (configuración por usuario). Toda
 * operación usa un cliente con el token del propio usuario, así que
 * las políticas RLS (`auth.uid() = user_id`) lo limitan a su fila
 * aunque el filtro falle: defensa en profundidad.
 */
export async function findSettings(
	client: SupabaseClient,
	userId: string,
): Promise<UserSettings> {
	const { data, error } = await client
		.from('profiles')
		.select('theme, avatar_shape, avatar_eyes')
		.eq('user_id', userId)
		.maybeSingle();

	if (error) throw mapProfileError(error, 'read');
	if (!data) return { theme: null, avatar: null };
	return toUserSettings(data);
}

/**
 * Guarda los ajustes (crea la fila si no existe). Lee primero y
 * fusiona: un PATCH parcial no debe borrar lo no enviado, y el upsert
 * sustituiría la fila entera.
 */
export async function saveSettings(
	client: SupabaseClient,
	userId: string,
	input: UpdateSettingsRequest,
): Promise<UserSettings> {
	const current = await findSettings(client, userId);
	const merged: UserSettings = {
		theme: input.theme ?? current.theme,
		avatar: input.avatar ?? current.avatar,
	};

	const { data, error } = await client
		.from('profiles')
		.upsert(
			{
				user_id: userId,
				theme: merged.theme,
				avatar_shape: merged.avatar?.shape ?? null,
				avatar_eyes: merged.avatar?.eyes ?? null,
				updated_at: new Date().toISOString(),
			},
			{ onConflict: 'user_id' },
		)
		.select('theme, avatar_shape, avatar_eyes')
		.single();

	if (error) throw mapProfileError(error, 'write');
	if (!data) throw ApiError.internal('Supabase returned an empty settings row');
	return toUserSettings(data);
}

/**
 * Lee los ajustes de varios usuarios de una vez (para enriquecer
 * listas como la de amigos). Sin fila → nulos, igual que en lectura
 * individual.
 */
export async function findSettingsMany(
	client: SupabaseClient,
	userIds: string[],
): Promise<Map<string, UserSettings>> {
	const settings = new Map<string, UserSettings>();
	if (userIds.length === 0) return settings;

	const { data, error } = await client
		.from('profiles')
		.select('user_id, theme, avatar_shape, avatar_eyes')
		.in('user_id', [...new Set(userIds)]);

	if (error) throw mapProfileError(error, 'read');
	for (const row of (data ?? []) as (ProfileRow & { user_id: string })[]) {
		settings.set(row.user_id, toUserSettings(row));
	}
	return settings;
}

function toUserSettings(row: ProfileRow): UserSettings {
	// Aunque los CHECK de la tabla lo garantizan, se valida contra los
	// esquemas: un valor insertado a mano nunca debe romper el contrato.
	const theme = themeSchema.safeParse(row.theme);
	const avatar = avatarSchema.safeParse(
		row.avatar_shape !== null && row.avatar_eyes !== null
			? { shape: row.avatar_shape, eyes: row.avatar_eyes }
			: null,
	);
	return {
		theme: theme.success ? theme.data : null,
		avatar: avatar.success ? avatar.data : null,
	};
}

/**
 * Traduce errores PostgREST a nuestro formato. Un 401/403 es token
 * inválido (RLS lo rechaza); el resto no filtra detalles del motor.
 */
export function mapProfileError(
	error: { code?: string; status?: number; message?: string },
	operation: 'read' | 'write',
): ApiError {
	logger.warn(
		`Profiles ${operation} rejected (code=${error.code ?? 'unknown'}, status=${error.status ?? '-'})`,
	);

	if (error.status === 401 || error.status === 403) {
		return ApiError.unauthorized('Invalid or expired token');
	}
	if (error.status === 429) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	if (error.status && error.status >= 500) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	return ApiError.internal('User settings are unavailable');
}
