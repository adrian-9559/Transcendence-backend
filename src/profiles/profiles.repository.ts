import { eq, inArray } from 'drizzle-orm';
import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import { profiles } from '../database/schema';
import type { Db } from '../database/client';
import {
	avatarSchema,
	themeSchema,
	type UpdateSettingsRequest,
	type UserSettings,
} from '../models';

/**
 * Acceso a la tabla `profiles` (configuración por usuario).
 *
 * Todas las operaciones reciben el manejador `db` ya abierto por quien
 * llama: con el rol `authenticated` (el usuario solo ve y toca su fila,
 * por RLS) o con `service_role` (para enriquecer el perfil de otros).
 *
 * El filtro por `user_id` va **además** de la RLS: si el filtro
 * fallara, la RLS seguiría挡住 el acceso. Defensa en profundidad.
 */

/** Fila de `profiles` con los nombres del esquema de TypeScript. */
export interface SettingsRow {
	theme: string | null;
	avatarShape: string | null;
	avatarEyes: string | null;
}

/**
 * Ajustes del portador del token. Sin fila → nulos: es el caso de las
 * cuentas anteriores a los ajustes.
 */
export async function findSettings(
	db: Db,
	userId: string,
): Promise<UserSettings> {
	try {
		const settings = await readSettings(db, userId);
		return settings ?? { theme: null, avatar: null };
	} catch (error) {
		throw mapProfileError(error, 'read');
	}
}

/**
 * Guarda los ajustes (crea la fila si no existe). Lee primero y
 * fusiona: un PATCH parcial no debe borrar lo no enviado, y el upsert
 * sustituiría la fila entera.
 *
 * Lectura y escritura van en la misma transacción (la que abre quien
 * llama): entre medias no puede colarse otra escritura.
 */
export async function saveSettings(
	db: Db,
	userId: string,
	input: UpdateSettingsRequest,
): Promise<UserSettings> {
	try {
		const current = await readSettings(db, userId);
		const merged: UserSettings = {
			theme: input.theme ?? current?.theme ?? null,
			avatar: input.avatar ?? current?.avatar ?? null,
		};
		const values = {
			theme: merged.theme,
			avatarShape: merged.avatar?.shape ?? null,
			avatarEyes: merged.avatar?.eyes ?? null,
			updatedAt: new Date(),
		};

		const rows = await db
			.insert(profiles)
			.values({ userId, ...values })
			.onConflictDoUpdate({ target: profiles.userId, set: values })
			.returning({
				theme: profiles.theme,
				avatarShape: profiles.avatarShape,
				avatarEyes: profiles.avatarEyes,
			});

		const row = rows[0];
		if (!row)
			throw ApiError.internal('Database returned an empty settings row');
		return toUserSettings(row);
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapProfileError(error, 'write');
	}
}

/**
 * Ajustes de varios usuarios de una vez (para enriquecer listas como
 * la de amigos). Sin fila → nulos, igual que en lectura individual.
 *
 * Se usa con `service_role`: la RLS solo deja leer la fila propia, y
 * aquí se necesitan los ajustes de otras personas.
 */
export async function findSettingsMany(
	db: Db,
	userIds: string[],
): Promise<Map<string, UserSettings>> {
	const settings = new Map<string, UserSettings>();
	if (userIds.length === 0) return settings;

	try {
		const rows = await db
			.select({
				userId: profiles.userId,
				theme: profiles.theme,
				avatarShape: profiles.avatarShape,
				avatarEyes: profiles.avatarEyes,
			})
			.from(profiles)
			.where(inArray(profiles.userId, [...new Set(userIds)]));

		for (const row of rows) {
			settings.set(row.userId, toUserSettings(row));
		}
		return settings;
	} catch (error) {
		throw mapProfileError(error, 'read');
	}
}

/** Lectura cruda: los ajustes validados o null si la cuenta aún no tiene. */
async function readSettings(
	db: Db,
	userId: string,
): Promise<UserSettings | null> {
	const rows = await db
		.select({
			theme: profiles.theme,
			avatarShape: profiles.avatarShape,
			avatarEyes: profiles.avatarEyes,
		})
		.from(profiles)
		.where(eq(profiles.userId, userId))
		.limit(1);
	const row = rows[0];
	return row ? toUserSettings(row) : null;
}

/**
 * Valida la fila contra los esquemas del contrato. Aunque los CHECK de
 * la tabla lo garantizan, un valor insertado a mano (o de una versión
 * anterior del enum) nunca debe romper la API: se cae a null.
 */
export function toUserSettings(row: SettingsRow): UserSettings {
	// Aunque los CHECK de la tabla lo garantizan, se valida contra los
	// esquemas: un valor insertado a mano nunca debe romper el contrato.
	const theme = themeSchema.safeParse(row.theme);
	const avatar = avatarSchema.safeParse(
		row.avatarShape !== null && row.avatarEyes !== null
			? { shape: row.avatarShape, eyes: row.avatarEyes }
			: null,
	);
	return {
		theme: theme.success ? theme.data : null,
		avatar: avatar.success ? avatar.data : null,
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
