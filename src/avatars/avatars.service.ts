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
 * EN: Uploads or replaces the bearer avatar photo and returns its URL.
 * ES: Sube o reemplaza la foto del avatar del portador y devuelve su URL.
 * @param accessToken EN: Bearer access token of the requester. / ES: Token Bearer del solicitante.
 * @param file EN: Buffer and mimetype to upload. / ES: Buffer y mimetype a subir.
 * @returns EN: Public URL of the new photo. / ES: URL pública de la foto nueva.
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
 * EN: Removes the bearer avatar photo and its storage object.
 * ES: Quita la foto del avatar del portador y su objeto almacenado.
 * @param accessToken EN: Bearer access token of the requester. / ES: Token Bearer del solicitante.
 * @returns EN: Response with null URL. / ES: Respuesta con URL nula.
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

/**
 * EN: Deletes the previous storage object unless it is the current one.
 * ES: Borra el objeto anterior salvo que sea el actual.
 * @param admin EN: Supabase admin client. / ES: Cliente admin de Supabase.
 * @param previousUrl EN: Previous public URL or null. / ES: URL pública anterior o null.
 * @param currentPath EN: Current object path or null. / ES: Ruta del objeto actual o null.
 * @returns EN: Nothing. / ES: Nada.
 */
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

/**
 * EN: Resolves the file extension for an already validated MIME type.
 * ES: Resuelve la extensión para un MIME ya validado.
 * @param mimetype EN: Validated MIME type. / ES: MIME ya validado.
 * @returns EN: File extension. / ES: Extensión del fichero.
 */
function extensionFor(mimetype: string): string {
	const ext = (AVATAR_MIME_TYPES as Record<string, string>)[mimetype];
	if (!ext) throw ApiError.badRequest('Avatar file must be JPEG, PNG or WebP');
	return ext;
}

/**
 * EN: Extracts the bucket path from a public URL, or null when foreign.
 * ES: Extrae la ruta del bucket desde una URL pública, o null si es ajena.
 * @param url EN: Public avatar URL. / ES: URL pública del avatar.
 * @returns EN: Bucket path or null. / ES: Ruta del bucket o null.
 */
function pathFromPublicUrl(url: string): string | null {
	const prefix = `${validateEnv().SUPABASE_URL}/storage/v1/object/public/${AVATAR_BUCKET}/`;
	return url.startsWith(prefix) ? url.slice(prefix.length) : null;
}
