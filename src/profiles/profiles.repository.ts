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

/**
 * EN: Returns the default profile view for accounts without a row.
 * ES: Devuelve la vista de perfil por defecto para cuentas sin fila.
 * @returns EN: Empty profile view with default level. / ES: Vista de perfil vacía con nivel por defecto.
 */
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
 * EN: Builds the public URL of an avatar object from its bucket path.
 * ES: Construye la URL pública de un objeto avatar desde su ruta del bucket.
 * @param path EN: Object path inside the avatars bucket. / ES: Ruta del objeto dentro del bucket avatars.
 * @returns EN: Stable public URL of the photo. / ES: URL pública estable de la foto.
 */
export function avatarPublicUrl(path: string): string {
	const { SUPABASE_URL } = validateEnv();
	return `${SUPABASE_URL}/storage/v1/object/public/avatars/${path}`;
}

/**
 * EN: Reads the bearer profile, falling back to defaults without a row.
 * ES: Lee el perfil del portador, con valores por defecto si no hay fila.
 * @param db EN: Open database handler. / ES: Manejador de base de datos abierto.
 * @param userId EN: Owner user id. / ES: Id del usuario propietario.
 * @returns EN: Validated profile view. / ES: Vista de perfil validada.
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
 * EN: Reads profiles for several users at once, defaulting missing rows.
 * ES: Lee los perfiles de varios usuarios a la vez, con defecto si falta fila.
 * @param db EN: Open database handler with service_role. / ES: Manejador de base de datos abierto con service_role.
 * @param userIds EN: User ids to fetch. / ES: Ids de usuario a leer.
 * @returns EN: Profile views mapped by user id. / ES: Vistas de perfil indexadas por id de usuario.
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
 * EN: Saves theme and avatar settings, creating the row if needed.
 * ES: Guarda los ajustes de tema y avatar, creando la fila si hace falta.
 * @param db EN: Open database handler. / ES: Manejador de base de datos abierto.
 * @param userId EN: Owner user id. / ES: Id del usuario propietario.
 * @param input EN: Partial settings to merge. / ES: Ajustes parciales a fusionar.
 * @returns EN: Merged user settings. / ES: Ajustes de usuario fusionados.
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
 * EN: Saves the visible name, creating the row if needed.
 * ES: Guarda el nombre visible, creando la fila si hace falta.
 * @param db EN: Open database handler. / ES: Manejador de base de datos abierto.
 * @param userId EN: Owner user id. / ES: Id del usuario propietario.
 * @param name EN: Visible name to store. / ES: Nombre visible a guardar.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Sets the level, creating the row if needed.
 * ES: Fija el nivel, creando la fila si hace falta.
 * @param db EN: Open database handler. / ES: Manejador de base de datos abierto.
 * @param userId EN: Owner user id. / ES: Id del usuario propietario.
 * @param level EN: Level to store. / ES: Nivel a guardar.
 * @returns EN: Stored level. / ES: Nivel guardado.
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
 * EN: Saves the avatar photo path, null to remove it.
 * ES: Guarda la ruta de la foto del avatar, null para quitarla.
 * @param db EN: Open database handler. / ES: Manejador de base de datos abierto.
 * @param userId EN: Owner user id. / ES: Id del usuario propietario.
 * @param path EN: Bucket path or null to clear. / ES: Ruta del bucket o null para limpiar.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Creates the profile row if missing, without touching existing rows.
 * ES: Crea la fila de perfil si falta, sin tocar las existentes.
 * @param db EN: Open database handler. / ES: Manejador de base de datos abierto.
 * @param userId EN: Owner user id. / ES: Id del usuario propietario.
 * @param name EN: Initial visible name. / ES: Nombre visible inicial.
 * @returns EN: Nothing. / ES: Nada.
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

/**
 * EN: Reads the raw profile row or null when the account has none.
 * ES: Lee la fila cruda del perfil o null si la cuenta no tiene.
 * @param db EN: Open database handler. / ES: Manejador de base de datos abierto.
 * @param userId EN: Owner user id. / ES: Id del usuario propietario.
 * @returns EN: Raw row or null. / ES: Fila cruda o null.
 */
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
 * EN: Finds the owner of a visible name, case-insensitive, or null.
 * ES: Busca el dueño de un nombre visible, insensible a mayúsculas, o null.
 * @param db EN: Open database handler. / ES: Manejador de base de datos abierto.
 * @param lowerName EN: Lowercased name to look up. / ES: Nombre en minúsculas a buscar.
 * @returns EN: Owner user id or null. / ES: Id del dueño o null.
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
 * EN: Validates a raw row into the public profile contract.
 * ES: Valida una fila cruda al contrato público del perfil.
 * @param row EN: Raw database row. / ES: Fila cruda de la base de datos.
 * @returns EN: Validated profile view. / ES: Vista de perfil validada.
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
 * EN: Translates a Postgres error into the API error format.
 * ES: Traduce un error de Postgres al formato de error de la API.
 * @param error EN: Raw caught error. / ES: Error crudo capturado.
 * @param operation EN: Failed operation kind. / ES: Tipo de operación fallida.
 * @returns EN: Mapped API error. / ES: Error de API traducido.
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
