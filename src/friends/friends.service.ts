import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import { fetchAuthUser, toPublicUser } from '../auth/auth.service';
import { getSupabaseAdminClient } from '../supabase/supabase.client';
import { withAdminDb, withUserDb } from '../database/client';
import type { User } from '../models';
import {
	emptyProfileView,
	findProfilesMany,
} from '../profiles/profiles.repository';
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
 * EN: Lists accepted friends plus incoming and outgoing requests with full profiles.
 * ES: Lista amigos aceptados más solicitudes entrantes y salientes con perfiles completos.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @returns EN: Friends, incoming and outgoing user lists. / ES: Listas de amigos, entrantes y salientes.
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
 * EN: Returns the friendship with the given user or throws 404.
 * ES: Devuelve la amistad con el usuario indicado o lanza 404.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @param friendId EN: Id of the other user. / ES: Identificador del otro usuario.
 * @returns EN: Friendship plus friend profile on success; throws 404 without relation. / ES: Amistad más perfil si hay relación; lanza 404 sin relación.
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
 * EN: Sends a request, or accepts a crossed incoming one directly.
 * ES: Envía una solicitud, o acepta directamente una entrante cruzada.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @param friendId EN: Id of the target user. / ES: Identificador del usuario destino.
 * @returns EN: Created pending request with created true on success; accepted friendship with created false on crossed incoming; throws 400/404/409 otherwise. / ES: Solicitud creada con created true si es nueva; amistad aceptada con created false si había entrante cruzada; lanza 400/404/409 en otro caso.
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
 * EN: Accepts the incoming request from the given user or throws 404.
 * ES: Acepta la solicitud entrante del usuario indicado o lanza 404.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @param friendId EN: Id of the requester to accept. / ES: Identificador del solicitante a aceptar.
 * @returns EN: Friendship plus friend profile. / ES: Amistad más perfil del amigo.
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
 * EN: Rejects, cancels or removes the friendship idempotently.
 * ES: Rechaza, cancela o deshace la amistad de forma idempotente.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @param friendId EN: Id of the other user. / ES: Identificador del otro usuario.
 * @returns EN: Removal confirmation. / ES: Confirmación de borrado.
 */
export async function removeFriend(
	accessToken: string,
	friendId: string,
): Promise<RemoveFriendResponse> {
	const me = await fetchAuthUser(accessToken);
	await withUserDb(me.id, (db) => removeBetween(db, me.id, friendId));
	return { removed: true };
}

/**
 * EN: Returns the id of the other party in the row.
 * ES: Devuelve el identificador de la otra parte de la fila.
 * @param row EN: Friendship row. / ES: Fila de amistad.
 * @param meId EN: Id of the current user. / ES: Identificador del usuario actual.
 * @returns EN: Id of the other user. / ES: Identificador del otro usuario.
 */
function otherParty(row: FriendshipRow, meId: string): string {
	return row.requesterId === meId ? row.addresseeId : row.requesterId;
}

/**
 * EN: Checks the target user exists, throwing 404 otherwise.
 * ES: Comprueba que el usuario destino existe, o lanza 404.
 * @param userId EN: Id of the user to check. / ES: Identificador del usuario a comprobar.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Converts ids into full public profiles.
 * ES: Convierte identificadores en perfiles públicos completos.
 * @param ids EN: User ids to enrich. / ES: Identificadores a enriquecer.
 * @returns EN: Empty array when ids is empty; public users in the same order otherwise. / ES: Arreglo vacío si no hay ids; usuarios públicos en el mismo orden en otro caso.
 */
export async function enrichUsers(ids: string[]): Promise<User[]> {
	if (ids.length === 0) return [];
	const admin = getSupabaseAdminClient();
	const viewsById = await withAdminDb((db) => findProfilesMany(db, ids));

	return Promise.all(
		ids.map(
			/**
			 * EN: Resolves one id into its public user.
			 * ES: Resuelve un identificador en su usuario público.
			 * @param id EN: User id to resolve. / ES: Identificador a resolver.
			 * @returns EN: Public user. / ES: Usuario público.
			 */
			async (id) => {
				const { data, error } = await admin.auth.admin.getUserById(id);
				if (error || !data.user) {
					throw ApiError.internal('Could not resolve friend profile');
				}
				return toPublicUser(data.user, viewsById.get(id) ?? emptyProfileView());
			},
		),
	);
}
