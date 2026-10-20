import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import { fetchAuthUser, toPublicUser } from '../auth/auth.service';
import { getSupabaseAdminClient } from '../supabase/supabase.client';
import { withAdminDb, withUserDb } from '../database/client';
import type { User, UserSettings } from '../models';
import { findSettingsMany } from '../profiles/profiles.repository';
import {
	acceptAsAddressee,
	createPending,
	findBetween,
	listForUser,
	removeBetween,
	toFriendship,
	type FriendshipRow,
} from './friendships.repository';
import type {
	FriendsListResponse,
	FriendshipResponse,
	RemoveFriendResponse,
} from '../models';

/**
 * `GET /api/friends` — amigos aceptados más solicitudes entrantes y
 * salientes del portador del token, cada grupo con perfiles completos.
 */
export async function listFriends(
	accessToken: string,
): Promise<FriendsListResponse> {
	const me = await fetchAuthUser(accessToken);
	const rows = await withUserDb(me.id, (db) => listForUser(db, me.id));

	const friends = rows
		.filter((row) => row.status === 'accepted')
		.map((row) => otherParty(row, me.id));
	const incoming = rows
		.filter((row) => row.status === 'pending' && row.addresseeId === me.id)
		.map((row) => otherParty(row, me.id));
	const outgoing = rows
		.filter((row) => row.status === 'pending' && row.requesterId === me.id)
		.map((row) => otherParty(row, me.id));

	const [friendsUsers, incomingUsers, outgoingUsers] = await Promise.all([
		enrichUsers(friends),
		enrichUsers(incoming),
		enrichUsers(outgoing),
	]);
	return {
		friends: friendsUsers,
		incoming: incomingUsers,
		outgoing: outgoingUsers,
	};
}

/**
 * `GET /api/friends/:userId` — la relación con ese usuario, si existe.
 */
export async function getFriendship(
	accessToken: string,
	friendId: string,
): Promise<FriendshipResponse> {
	const me = await fetchAuthUser(accessToken);
	const row = await withUserDb(me.id, (db) => findBetween(db, me.id, friendId));

	if (!row) throw ApiError.notFound('No friendship with this user');
	const [friend] = await enrichUsers([otherParty(row, me.id)]);
	return { friendship: toFriendship(row), friend };
}

/**
 * `POST /api/friends` — envía una solicitud. Si ya existe una pendiente
 * entrante de ese usuario, se acepta directamente (200) en vez de
 * dejar dos filas cruzadas: la PK del par lo impediría de todos modos.
 */
export async function addFriend(
	accessToken: string,
	friendId: string,
): Promise<{ response: FriendshipResponse; created: boolean }> {
	const me = await fetchAuthUser(accessToken);
	if (me.id === friendId) {
		throw ApiError.badRequest('You cannot send a friend request to yourself');
	}

	const existing = await withUserDb(me.id, (db) =>
		findBetween(db, me.id, friendId),
	);
	if (!existing) {
		await ensureUserExists(friendId);
		const row = await withUserDb(me.id, (db) =>
			createPending(db, me.id, friendId),
		);
		const [friend] = await enrichUsers([friendId]);
		return {
			response: { friendship: toFriendship(row), friend },
			created: true,
		};
	}
	if (existing.status === 'accepted') {
		throw ApiError.conflict('You are already friends with this user');
	}
	if (existing.requesterId === me.id) {
		throw ApiError.conflict('Friend request already sent');
	}

	const row = await withUserDb(me.id, (db) =>
		acceptAsAddressee(db, friendId, me.id),
	);
	const [friend] = await enrichUsers([friendId]);
	return {
		response: { friendship: toFriendship(row), friend },
		created: false,
	};
}

/**
 * `POST /api/friends/:userId/accept` — acepta la solicitud entrante de
 * ese usuario. Cualquier otro caso (sin fila, ya aceptada, saliente)
 * es 404: no se revela nada sobre relaciones ajenas o inexistentes.
 */
export async function acceptFriend(
	accessToken: string,
	friendId: string,
): Promise<FriendshipResponse> {
	const me = await fetchAuthUser(accessToken);
	const existing = await withUserDb(me.id, (db) =>
		findBetween(db, me.id, friendId),
	);

	if (
		!existing ||
		existing.status !== 'pending' ||
		existing.requesterId !== friendId
	) {
		throw ApiError.notFound('No pending friend request from this user');
	}

	const row = await withUserDb(me.id, (db) =>
		acceptAsAddressee(db, friendId, me.id),
	);
	const [friend] = await enrichUsers([friendId]);
	return { friendship: toFriendship(row), friend };
}

/**
 * `DELETE /api/friends/:userId` — rechaza, cancela o deshace la
 * amistad. Idempotente: sin fila se responde éxito igual, como en el
 * borrado de cuenta.
 */
export async function removeFriend(
	accessToken: string,
	friendId: string,
): Promise<RemoveFriendResponse> {
	const me = await fetchAuthUser(accessToken);
	await withUserDb(me.id, (db) => removeBetween(db, me.id, friendId));
	return { removed: true };
}

function otherParty(row: FriendshipRow, meId: string): string {
	return row.requesterId === meId ? row.addresseeId : row.requesterId;
}

/**
 * Comprueba que el destinatario existe antes de crear la fila, para
 * responder 404 en vez de dejar que la FK falle con un 500.
 * Se reutiliza desde groups (invitaciones).
 */
export async function ensureUserExists(userId: string): Promise<void> {
	const admin = getSupabaseAdminClient();
	const { data, error } = await admin.auth.admin.getUserById(userId);
	if (error || !data.user) {
		logger.warn(`Friend target not found: ${userId}`);
		throw ApiError.notFound('User not found');
	}
}

/**
 * Convierte ids en perfiles públicos completos (identidad de Auth +
 * ajustes de profiles). Falla cerrado: con cascade de borrado toda
 * fila apunta a usuarios existentes, así que un fallo aquí es del
 * proveedor, no del cliente. Se reutiliza desde chat (conversaciones).
 */
export async function enrichUsers(ids: string[]): Promise<User[]> {
	if (ids.length === 0) return [];
	const admin = getSupabaseAdminClient();
	const settingsById = await withAdminDb((db) => findSettingsMany(db, ids));

	return Promise.all(
		ids.map(async (id) => {
			const { data, error } = await admin.auth.admin.getUserById(id);
			if (error || !data.user) {
				throw ApiError.internal('Could not resolve friend profile');
			}
			const settings: UserSettings = settingsById.get(id) ?? {
				theme: null,
				avatar: null,
			};
			return toPublicUser(data.user, settings);
		}),
	);
}
