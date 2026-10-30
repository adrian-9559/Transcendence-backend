import { randomUUID } from 'node:crypto';
import { fetchAuthUser } from '../auth/auth.service';
import { withUserDb } from '../database/client';
import { getSupabaseAdminClient } from '../supabase/supabase.client';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import { validateEnv } from '../config/env.validation';
import {
	avatarPublicUrl,
	findProfile,
	setAvatarUrl,
} from '../profiles/profiles.repository';

/**
 * Fotos de perfil en el bucket `avatars` de Supabase Storage.
 *
 * El backend media la subida con `service_role`: valida MIME y tamaño
 * antes de tocar la red, nombra el objeto sin datos del usuario
 * (`<userId>/<uuid>.<ext>`) y borra la foto anterior al reemplazar. La
 * lectura es pública (ver `supabase/storage-avatars.sql`), así que la
 * URL guardada es estable y cacheable.
 */

/** Bucket de fotos de perfil (ver `supabase/storage-avatars.sql`). */
export const AVATAR_BUCKET = 'avatars';

/** Tope de subida: 2 MB. El frontend comprime antes de enviar. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/** MIME aceptados y su extensión. Gemelo del `fileFilter` de la ruta. */
export const AVATAR_MIME_TYPES = {
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp',
} as const;

export interface AvatarUpload {
	buffer: Buffer;
	mimetype: string;
}

export interface AvatarResponse {
	avatarUrl: string | null;
}

/**
 * `POST /api/auth/avatar` — sube (o reemplaza) la foto del portador del
 * token. Responde con la URL pública; la fila guarda solo la ruta.
 */
export async function uploadAvatar(
	accessToken: string,
	file: AvatarUpload,
): Promise<AvatarResponse> {
	const me = await fetchAuthUser(accessToken);
	const ext = extensionFor(file.mimetype);
	const path = `${me.id}/${randomUUID()}.${ext}`;
	const admin = getSupabaseAdminClient();

	const { error } = await admin.storage
		.from(AVATAR_BUCKET)
		.upload(path, file.buffer, { contentType: file.mimetype, upsert: false });
	if (error) {
		logger.warn(`Avatar upload failed for ${me.id}: ${error.message}`);
		throw ApiError.internal('Avatar upload failed');
	}

	const previous = await withUserDb(me.id, (db) => findProfile(db, me.id));
	await withUserDb(me.id, (db) => setAvatarUrl(db, me.id, path));
	await removeObjectIfExists(admin, previous.avatarUrl, path);

	return { avatarUrl: avatarPublicUrl(path) };
}

/**
 * `DELETE /api/auth/avatar` — quita la foto del portador del token y
 * borra el objeto. Idempotente: sin foto se responde éxito igual.
 */
export async function removeAvatar(
	accessToken: string,
): Promise<AvatarResponse> {
	const me = await fetchAuthUser(accessToken);
	const previous = await withUserDb(me.id, (db) => findProfile(db, me.id));
	await withUserDb(me.id, (db) => setAvatarUrl(db, me.id, null));
	await removeObjectIfExists(
		getSupabaseAdminClient(),
		previous.avatarUrl,
		null,
	);
	return { avatarUrl: null };
}

/** Borra el objeto anterior; si falla, aviso al log sin romper la petición. */
async function removeObjectIfExists(
	admin: ReturnType<typeof getSupabaseAdminClient>,
	previousUrl: string | null,
	currentPath: string | null,
): Promise<void> {
	const oldPath = previousUrl ? pathFromPublicUrl(previousUrl) : null;
	if (!oldPath || oldPath === currentPath) return;
	const { error } = await admin.storage.from(AVATAR_BUCKET).remove([oldPath]);
	if (error) {
		logger.warn(`Avatar cleanup failed for ${oldPath}: ${error.message}`);
	}
}

/** Extensión para un MIME ya validado por el `fileFilter` de la ruta. */
function extensionFor(mimetype: string): string {
	const ext = (AVATAR_MIME_TYPES as Record<string, string>)[mimetype];
	if (!ext) throw ApiError.badRequest('Avatar file must be JPEG, PNG or WebP');
	return ext;
}

/** Ruta del objeto a partir de su URL pública, o null si no es nuestra. */
function pathFromPublicUrl(url: string): string | null {
	const prefix = `${validateEnv().SUPABASE_URL}/storage/v1/object/public/${AVATAR_BUCKET}/`;
	return url.startsWith(prefix) ? url.slice(prefix.length) : null;
}
