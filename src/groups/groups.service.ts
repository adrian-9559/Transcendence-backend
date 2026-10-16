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
	GroupListResponse,
	RemoveMemberResponse,
	User,
} from '../models';
import {
	addMembers,
	createGroupRow,
	deleteGroup,
	getGroupRow,
	listMembers,
	listMyGroupIds,
	removeMember,
	type GroupRow,
} from './groups.repository';
import { listGroupMessages } from '../chat/chat.repository';

/**
 * `POST /api/groups` — crea un grupo con nombre e invitados. El creador
 * queda incluido siempre. No hace falta ser amigos entre sí: basta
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
 */
export async function addGroupMember(
	accessToken: string,
	groupId: string,
	userId: string,
): Promise<ChatGroup> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const admin = getSupabaseAdminClient();

	await requireMember(scoped, admin, groupId, me.id);
	await ensureUserExists(userId);
	await addMembers(admin, groupId, [userId]);
	const members = await listMembers(admin, groupId);
	return toChatGroup(
		(await getGroupRow(scoped, groupId)) as GroupRow,
		await enrichUsers(members),
	);
}

/**
 * `DELETE /api/groups/:groupId/members/:userId` — saca a un miembro
 * (o sale uno mismo). Solo un miembro puede hacerlo. Idempotente, y
 * si el grupo se queda vacío se borra solo.
 */
export async function removeGroupMember(
	accessToken: string,
	groupId: string,
	userId: string,
): Promise<RemoveMemberResponse> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const admin = getSupabaseAdminClient();

	const members = await requireMember(scoped, admin, groupId, me.id);
	await removeMember(admin, groupId, userId);
	if (!members.some((id) => id !== userId)) {
		await deleteGroup(admin, groupId);
	}
	return { removed: true };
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
 * Devuelve la lista para reutilizarla sin releer.
 */
async function requireMember(
	scoped: ReturnType<typeof getUserScopedClient>,
	admin: ReturnType<typeof getSupabaseAdminClient>,
	groupId: string,
	userId: string,
): Promise<string[]> {
	const row = await getGroupRow(scoped, groupId);
	if (!row) throw ApiError.notFound('Group not found');
	const members = await listMembers(admin, groupId);
	if (!members.includes(userId)) {
		throw ApiError.notFound('Group not found');
	}
	return members;
}

function toChatGroup(row: GroupRow, members: User[]): ChatGroup {
	return {
		id: row.id,
		name: row.name,
		members,
		createdAt: row.created_at,
	};
}
