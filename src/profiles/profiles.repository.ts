import { eq, inArray, sql } from 'drizzle-orm';
import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import { profiles } from '../database/schema';
import { validateEnv } from '../config/env.validation';
import type { Db } from '../database/client';
import {
	avatarSchema,
	themeSchema,
	type Avatar,
	type Theme,
	type UpdateSettingsRequest,
	type UserSettings,
} from '../models';

/**
 * Acceso a la tabla `profiles` (perfil por usuario: nombre, ajustes,
 * nivel y foto).
 *
 * Todas las operaciones reciben el manejador `db` ya abierto por quien
 * llama: con el rol `authenticated` (el usuario solo ve y toca su fila,
 * por RLS) o con `service_role` (para enriquecer el perfil de otros).
 *
 * El filtro por `user_id` va **además** de la RLS: si el filtro
 * fallara, la RLS seguiría挡住 el acceso. Defensa en profundidad.
 */

/** Nivel de una cuenta sin fila: aún no ha jugado nada. */
export const DEFAULT_LEVEL = 1;

/** Color del avatar para filas antiguas (con forma y ojos pero sin color). */
export const DEFAULT_AVATAR_COLOR = 'mono' as const satisfies Theme;

/** Fila de `profiles` con los nombres del esquema de TypeScript. */
export interface ProfileRow {
	name: string | null;
	theme: string | null;
	avatarShape: string | null;
	avatarEyes: string | null;
	avatarColor: string | null;
	/** Ruta del objeto en el bucket `avatars`, no la URL. */
	avatarUrl: string | null;
	level: number;
}

/**
 * Perfil validado para el contrato público. `avatarUrl` ya es la URL
 * pública completa (o null si usa avatar generado); `level` siempre
 * viene (>= 1, con `DEFAULT_LEVEL` si no hay fila).
 */
export interface ProfileView {
	name: string | null;
	theme: Theme | null;
	avatar: Avatar | null;
	avatarUrl: string | null;
	level: number;
}

/** Perfil sin fila: nulos y nivel inicial (cuentas anteriores). */
export function emptyProfileView(): ProfileView {
	return {
		name: null,
		theme: null,
		avatar: null,
		avatarUrl: null,
		level: DEFAULT_LEVEL,
	};
}

/**
 * URL pública de una foto a partir de su ruta en el bucket `avatars`.
 * El bucket es de lectura pública, así que la URL es estable y
 * cacheable; la escritura la media el backend (ver `avatars.service`).
 */
export function avatarPublicUrl(path: string): string {
	const { SUPABASE_URL } = validateEnv();
	return `${SUPABASE_URL}/storage/v1/object/public/avatars/${path}`;
}

/**
 * Perfil del portador del token. Sin fila → valores por defecto: es el
 * caso de las cuentas anteriores a los ajustes.
 */
export async function findProfile(
	db: Db,
	userId: string,
): Promise<ProfileView> {
	try {
		const row = await readProfileRow(db, userId);
		return row ? toProfileView(row) : emptyProfileView();
	} catch (error) {
		throw mapProfileError(error, 'read');
	}
}

/**
 * Perfiles de varios usuarios de una vez (para enriquecer listas como
 * la de amigos o el perfil público de otro piloto). Sin fila →
 * valores por defecto, igual que en lectura individual.
 *
 * Se usa con `service_role`: la RLS solo deja leer la fila propia, y
 * aquí se necesitan los perfiles de otras personas.
 */
export async function findProfilesMany(
	db: Db,
	userIds: string[],
): Promise<Map<string, ProfileView>> {
	const ids = [...new Set(userIds)];
	const views = new Map<string, ProfileView>();
	for (const id of ids) views.set(id, emptyProfileView());
	if (ids.length === 0) return views;

	try {
		const rows = await db
			.select({
				userId: profiles.userId,
				name: profiles.name,
				theme: profiles.theme,
				avatarShape: profiles.avatarShape,
				avatarEyes: profiles.avatarEyes,
				avatarColor: profiles.avatarColor,
				avatarUrl: profiles.avatarUrl,
				level: profiles.level,
			})
			.from(profiles)
			.where(inArray(profiles.userId, ids));

		for (const row of rows) {
			views.set(
				row.userId,
				toProfileView({
					name: row.name,
					theme: row.theme,
					avatarShape: row.avatarShape,
					avatarEyes: row.avatarEyes,
					avatarColor: row.avatarColor,
					avatarUrl: row.avatarUrl,
					level: row.level,
				}),
			);
		}
		return views;
	} catch (error) {
		throw mapProfileError(error, 'read');
	}
}

/**
 * Guarda los ajustes (crea la fila si no existe). Lee primero y
 * fusiona: un PATCH parcial no debe borrar lo no enviado, y el upsert
 * sustituiría la fila entera. Solo toca theme y avatar: `name`,
 * `level` y `avatarUrl` se conservan.
 */
export async function saveSettings(
	db: Db,
	userId: string,
	input: UpdateSettingsRequest,
): Promise<UserSettings> {
	try {
		const current = await readProfileRow(db, userId);
		const view = current ? toProfileView(current) : null;
		const merged: UserSettings = {
			theme: input.theme ?? view?.theme ?? null,
			avatar: input.avatar ?? view?.avatar ?? null,
		};
		const values = {
			theme: merged.theme,
			avatarShape: merged.avatar?.shape ?? null,
			avatarEyes: merged.avatar?.eyes ?? null,
			avatarColor: merged.avatar?.color ?? null,
			updatedAt: new Date(),
		};

		const rows = await db
			.insert(profiles)
			.values({ userId, ...values })
			.onConflictDoUpdate({ target: profiles.userId, set: values })
			.returning({ userId: profiles.userId });

		if (!rows[0])
			throw ApiError.internal('Database returned an empty settings row');
		return merged;
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapProfileError(error, 'write');
	}
}

/**
 * Guarda el nombre visible (crea la fila si no existe). Solo toca
 * `name`: es la copia de lectura de `user_metadata.name` de Auth, y el
 * servicio de perfil las mantiene juntas.
 */
export async function saveProfileName(
	db: Db,
	userId: string,
	name: string,
): Promise<void> {
	try {
		const rows = await db
			.insert(profiles)
			.values({ userId, name, updatedAt: new Date() })
			.onConflictDoUpdate({
				target: profiles.userId,
				set: { name, updatedAt: new Date() },
			})
			.returning({ userId: profiles.userId });
		if (!rows[0])
			throw ApiError.internal('Database returned an empty profile row');
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapProfileError(error, 'write');
	}
}

/**
 * Fija el nivel (crea la fila si no existe). Solo toca `level`: solo
 * lo llama el servidor (p. ej. `recordMatch`), nunca el cliente.
 */
export async function setLevel(
	db: Db,
	userId: string,
	level: number,
): Promise<number> {
	try {
		const rows = await db
			.insert(profiles)
			.values({ userId, level, updatedAt: new Date() })
			.onConflictDoUpdate({
				target: profiles.userId,
				set: { level, updatedAt: new Date() },
			})
			.returning({ level: profiles.level });
		const row = rows[0];
		if (!row) throw ApiError.internal('Database returned an empty profile row');
		return row.level;
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapProfileError(error, 'write');
	}
}

/**
 * Guarda la ruta de la foto (`null` para quitarla). Solo toca
 * `avatarUrl`.
 */
export async function setAvatarUrl(
	db: Db,
	userId: string,
	path: string | null,
): Promise<void> {
	try {
		const rows = await db
			.insert(profiles)
			.values({ userId, avatarUrl: path, updatedAt: new Date() })
			.onConflictDoUpdate({
				target: profiles.userId,
				set: { avatarUrl: path, updatedAt: new Date() },
			})
			.returning({ userId: profiles.userId });
		if (!rows[0])
			throw ApiError.internal('Database returned an empty profile row');
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapProfileError(error, 'write');
	}
}

/**
 * Crea la fila si no existe, sin tocarla si ya la hay. Para el alta:
 * la cuenta existe en Auth pero aún no tiene perfil.
 */
export async function ensureProfileRow(
	db: Db,
	userId: string,
	name: string | null,
): Promise<void> {
	try {
		await db
			.insert(profiles)
			.values({ userId, name })
			.onConflictDoNothing({ target: profiles.userId });
	} catch (error) {
		throw mapProfileError(error, 'write');
	}
}

/** Lectura cruda: la fila validada o null si la cuenta aún no tiene. */
async function readProfileRow(
	db: Db,
	userId: string,
): Promise<ProfileRow | null> {
	const rows = await db
		.select({
			name: profiles.name,
			theme: profiles.theme,
			avatarShape: profiles.avatarShape,
			avatarEyes: profiles.avatarEyes,
			avatarColor: profiles.avatarColor,
			avatarUrl: profiles.avatarUrl,
			level: profiles.level,
		})
		.from(profiles)
		.where(eq(profiles.userId, userId))
		.limit(1);
	return rows[0] ?? null;
}

/**
 * Dueño de un nombre visible (comparación insensible a mayúsculas), o
 * null si nadie lo tiene en la tabla. Segunda pata de la unicidad del
 * nombre junto al `user_metadata` de Auth: cubre filas escritas a mano
 * o desincronizadas. Quien llama excluye al propio usuario.
 */
export async function findProfileNameOwner(
	db: Db,
	lowerName: string,
): Promise<string | null> {
	try {
		const rows = await db
			.select({ userId: profiles.userId })
			.from(profiles)
			.where(sql`lower(${profiles.name}) = ${lowerName}`)
			.limit(1);
		return rows[0]?.userId ?? null;
	} catch (error) {
		throw mapProfileError(error, 'read');
	}
}

/**
 * Valida la fila contra los esquemas del contrato. Aunque los CHECK de
 * la tabla lo garantizan, un valor insertado a mano (o de una versión
 * anterior del enum) nunca debe romper la API: se cae a null. Las filas
 * antiguas con forma y ojos pero sin color leen `mono` por defecto.
 */
export function toProfileView(row: ProfileRow): ProfileView {
	const name =
		row.name !== null && row.name.trim().length >= 1 ? row.name : null;
	const theme = themeSchema.safeParse(row.theme);
	const avatar = avatarSchema.safeParse(
		row.avatarShape !== null && row.avatarEyes !== null
			? {
					shape: row.avatarShape,
					eyes: row.avatarEyes,
					color: row.avatarColor ?? DEFAULT_AVATAR_COLOR,
				}
			: null,
	);
	const level =
		Number.isInteger(row.level) && row.level >= 1 ? row.level : DEFAULT_LEVEL;
	return {
		name,
		theme: theme.success ? theme.data : null,
		avatar: avatar.success ? avatar.data : null,
		avatarUrl: row.avatarUrl ? avatarPublicUrl(row.avatarUrl) : null,
		level,
	};
}

/**
 * Traduce un error de Postgres al formato de la API. Un 401/403 es
 * token inválido (la RLS lo rechaza); el resto no filtra detalles del
 * motor.
 */
export function mapProfileError(
	error: unknown,
	operation: 'read' | 'write',
): ApiError {
	return mapDatabaseError(error, {
		label: 'Profiles',
		operation,
		message: 'User settings are unavailable',
	});
}
