import { ApiError } from '../common/http/api-error';
import { fetchAuthUser } from '../auth/auth.service';
import { enrichUsers, ensureUserExists } from '../friends/friends.service';
import {
	getSupabaseAdminClient,
	getUserScopedClient,
} from '../supabase/supabase.client';
import type {
	ChatGroup,
	ChatHistoryQuery,
	ChatHistoryResponse,
	CreateGroupRequest,
	DeleteGroupResponse,
	GroupListResponse,
	RemoveMemberResponse,
	User,
} from '../models';
import {
	addMembers,
	createGroupRow,
	deleteGroup as deleteGroupRow,
	getGroupRow,
	listMembers,
	listMyGroupIds,
	removeMember,
	type GroupRow,
} from './groups.repository';
import { listGroupMessages } from '../chat/chat.repository';
import {
	publishGroupDeleted,
	publishMemberAdded,
	publishMemberRemoved,
} from '../chat/chat.events';

/**
 * `POST /api/groups` — crea un grupo con nombre e invitados. El creador
 * queda incluido siempre y es su administrador (`created_by`): el único
 * que puede eliminarlo. No hace falta ser amigos entre sí: basta
 * coincidir en el grupo.
 */
export async function createGroup(
	accessToken: string,
	input: CreateGroupRequest,
): Promise<ChatGroup> {
	const me = await fetchAuthUser(accessToken);
	const invited = [...new Set(input.memberIds.filter((id) => id !== me.id))];
	if (invited.length === 0) {
		throw ApiError.badRequest('Invite at least one other member');
	}
	for (const userId of invited) {
		await ensureUserExists(userId);
	}

	const scoped = getUserScopedClient(accessToken);
	const admin = getSupabaseAdminClient();
	const row = await createGroupRow(scoped, input.name, me.id);
	await addMembers(admin, row.id, [me.id, ...invited]);
	return toChatGroup(row, await enrichUsers([me.id, ...invited]));
}

/**
 * `GET /api/groups` — grupos donde participa el portador, cada uno con
 * sus miembros enriquecidos. Sin query params, por convención del repo.
 */
export async function listGroups(
	accessToken: string,
): Promise<GroupListResponse> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const admin = getSupabaseAdminClient();

	const groupIds = await listMyGroupIds(scoped, me.id);
	const groups = await Promise.all(
		groupIds.map(async (groupId) => {
			const row = await getGroupRow(scoped, groupId);
			if (!row) return null;
			return toChatGroup(
				row,
				await enrichUsers(await listMembers(admin, groupId)),
			);
		}),
	);
	return { groups: groups.filter((group) => group !== null) };
}

/**
 * `POST /api/groups/:groupId/members` — añade un miembro. Solo un
 * miembro puede invitar (404 si no lo eres). Idempotente.
 *
 * Los conectados se enteran por el WebSocket: `member_added` para los
 * que ya estaban y para el que entra.
 */
export async function addGroupMember(
	accessToken: string,
	groupId: string,
	userId: string,
): Promise<ChatGroup> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const admin = getSupabaseAdminClient();

	const { row, members } = await requireMember(scoped, admin, groupId, me.id);
	await ensureUserExists(userId);
	const wasMember = members.includes(userId);
	await addMembers(admin, groupId, [userId]);
	if (!wasMember) {
		announceMemberAdded(row, [...members, userId], userId, me.id);
	}
	const updated = await listMembers(admin, groupId);
	return toChatGroup(
		(await getGroupRow(scoped, groupId)) as GroupRow,
		await enrichUsers(updated),
	);
}

/**
 * `DELETE /api/groups/:groupId/members/:userId` — saca a un miembro
 * (o sale uno mismo). Solo un miembro puede hacerlo. Idempotente.
 *
 * Al administrador solo se le saca él mismo: si cualquier miembro
 * pudiera echarlo, el grupo se disolvería sin que su administrador lo
 * hubiera decidido. Si el administrador se va, el grupo se disuelve
 * (sus mensajes caen en cascada): no queda nadie con autoridad para
 * eliminarlo.
 *
 * Los conectados se enteran por el WebSocket: `group_deleted` si el
 * grupo desaparece, `member_removed` si solo se va un miembro.
 */
export async function removeGroupMember(
	accessToken: string,
	groupId: string,
	userId: string,
): Promise<RemoveMemberResponse> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const admin = getSupabaseAdminClient();

	const { row, members } = await requireMember(scoped, admin, groupId, me.id);
	const isAdmin = row.created_by === me.id;
	const targetIsAdmin = row.created_by === userId;
	if (targetIsAdmin && !isAdmin) {
		throw ApiError.forbidden('Only the group admin can remove the admin');
	}

	await removeMember(admin, groupId, userId);
	if (targetIsAdmin) {
		await deleteGroupRow(admin, groupId);
		announceGroupDeleted(row, members);
	} else {
		announceMemberRemoved(row, members, userId, me.id);
	}
	return { removed: true };
}

/**
 * `DELETE /api/groups/:groupId` — elimina el grupo entero (con sus
 * mensajes). Solo el administrador —el creador— puede hacerlo: el resto
 * de miembros recibe 403 y quien no es miembro, 404 (no se revela si el
 * grupo existe).
 */
export async function deleteGroup(
	accessToken: string,
	groupId: string,
): Promise<DeleteGroupResponse> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const admin = getSupabaseAdminClient();

	const { row, members } = await requireMember(scoped, admin, groupId, me.id);
	if (row.created_by !== me.id) {
		throw ApiError.forbidden('Only the group admin can delete the group');
	}

	await deleteGroupRow(admin, groupId);
	announceGroupDeleted(row, members);
	return { deleted: true };
}

/**
 * Avisa por el WebSocket a los miembros conectados de que el grupo ya
 * no existe: el gateway reparte el frame `group_deleted` a sus sockets.
 */
function announceGroupDeleted(row: GroupRow, memberIds: string[]): void {
	publishGroupDeleted({
		groupId: row.id,
		name: row.name,
		memberIds,
	});
}

/**
 * Avisa por el WebSocket de que un miembro ha entrado. Lo reciben los
 * que ya estaban y el que entra: así este último abre la conversación
 * sin recargar y el resto actualiza su lista de miembros.
 */
function announceMemberAdded(
	row: GroupRow,
	memberIds: string[],
	userId: string,
	addedBy: string,
): void {
	publishMemberAdded({
		groupId: row.id,
		name: row.name,
		userId,
		addedBy,
		memberIds,
	});
}

/**
 * Avisa por el WebSocket de que un miembro ha salido (o ha sido
 * expulsado). Lo reciben los que quedaban y también el que se va: así
 * cierra la conversación y los demás actualizan su lista de miembros.
 */
function announceMemberRemoved(
	row: GroupRow,
	memberIds: string[],
	userId: string,
	removedBy: string,
): void {
	publishMemberRemoved({
		groupId: row.id,
		name: row.name,
		userId,
		removedBy,
		memberIds,
	});
}

/**
 * `GET /api/groups/:groupId/messages` — historial del grupo en
 * ascendente, paginado igual que el 1:1 (`?before=<iso>&limit=<1-100>`).
 * Solo miembros: cualquier otro caso es 404, sin revelar nada (misma
 * regla que el resto de rutas de grupo).
 */
export async function getGroupHistory(
	accessToken: string,
	groupId: string,
	query: ChatHistoryQuery,
): Promise<ChatHistoryResponse> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const admin = getSupabaseAdminClient();

	await requireMember(scoped, admin, groupId, me.id);
	return { messages: await listGroupMessages(scoped, groupId, query) };
}

/**
 * 404 si el usuario no es miembro (ni revela si el grupo existe).
 * Devuelve la fila del grupo (con su administrador) y la lista de
 * miembros para reutilizarlos sin releer.
 */
async function requireMember(
	scoped: ReturnType<typeof getUserScopedClient>,
	admin: ReturnType<typeof getSupabaseAdminClient>,
	groupId: string,
	userId: string,
): Promise<{ row: GroupRow; members: string[] }> {
	const row = await getGroupRow(scoped, groupId);
	if (!row) throw ApiError.notFound('Group not found');
	const members = await listMembers(admin, groupId);
	if (!members.includes(userId)) {
		throw ApiError.notFound('Group not found');
	}
	return { row, members };
}

function toChatGroup(row: GroupRow, members: User[]): ChatGroup {
	return {
		id: row.id,
		name: row.name,
		members,
		adminId: row.created_by,
		createdAt: row.created_at,
	};
}
