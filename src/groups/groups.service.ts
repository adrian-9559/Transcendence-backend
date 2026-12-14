import { ApiError } from '../common/http/api-error';
import { fetchAuthUser } from '../auth/auth.service';
import { enrichUsers, ensureUserExists } from '../friends/friends.service';
import { withAdminDb, withUserDb } from '../database/client';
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
 * EN: Creates a group with name and guests, including the creator as admin.
 * ES: Crea un grupo con nombre e invitados, incluyendo al creador como admin.
 * @param accessToken EN: Bearer token of the creator. / ES: Token portador del creador.
 * @param input EN: Group name and member ids. / ES: Nombre del grupo e ids de miembros.
 * @returns EN: Created group with members. / ES: Grupo creado con miembros.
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

	const row = await withUserDb(me.id, (db) =>
		createGroupRow(db, input.name, me.id),
	);
	await withAdminDb((db) => addMembers(db, row.id, [me.id, ...invited]));
	return toChatGroup(row, await enrichUsers([me.id, ...invited]));
}

/**
 * EN: Lists groups where the bearer takes part with enriched members.
 * ES: Lista grupos donde participa el portador con miembros enriquecidos.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @returns EN: Group list. / ES: Lista de grupos.
 */
export async function listGroups(
	accessToken: string,
): Promise<GroupListResponse> {
	const me = await fetchAuthUser(accessToken);
	const groupIds = await withUserDb(me.id, (db) => listMyGroupIds(db, me.id));
	const groups = await Promise.all(
		groupIds.map(
			/**
			 * EN: Resolves one group id into its public group or null.
			 * ES: Resuelve un id de grupo en su grupo público o nulo.
			 * @param groupId EN: Group id to resolve. / ES: Identificador a resolver.
			 * @returns EN: Public group on membership / null when hidden by RLS or missing. / ES: Grupo público si es miembro / nulo si RLS lo oculta o no existe.
			 */
			async (groupId) => {
				const row = await withUserDb(me.id, (db) => getGroupRow(db, groupId));
				if (!row) return null;
				return toChatGroup(
					row,
					await enrichUsers(
						await withAdminDb((db) => listMembers(db, groupId)),
					),
				);
			},
		),
	);
	return { groups: groups.filter((group) => group !== null) };
}

/**
 * EN: Adds a member to the group idempotently and announces it.
 * ES: Añade un miembro al grupo de forma idempotente y lo anuncia.
 * @param accessToken EN: Bearer token of the inviter. / ES: Token portador de quien invita.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @param userId EN: Id of the user to add. / ES: Identificador del usuario a añadir.
 * @returns EN: Updated group. / ES: Grupo actualizado.
 */
export async function addGroupMember(
	accessToken: string,
	groupId: string,
	userId: string,
): Promise<ChatGroup> {
	const me = await fetchAuthUser(accessToken);

	const { row, members } = await requireMember(groupId, me.id);
	await ensureUserExists(userId);
	const wasMember = members.includes(userId);
	await withAdminDb((db) => addMembers(db, groupId, [userId]));
	if (!wasMember) {
		announceMemberAdded(row, [...members, userId], userId, me.id);
	}
	const updated = await withAdminDb((db) => listMembers(db, groupId));
	return toChatGroup(
		(await withUserDb(me.id, (db) => getGroupRow(db, groupId))) as GroupRow,
		await enrichUsers(updated),
	);
}

/**
 * EN: Removes a member or leaves the group, dissolving it if the admin leaves.
 * ES: Saca a un miembro o sale del grupo, disolviéndolo si sale el admin.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @param userId EN: Id of the user to remove. / ES: Identificador del usuario a sacar.
 * @returns EN: Removal confirmation. / ES: Confirmación de borrado.
 */
export async function removeGroupMember(
	accessToken: string,
	groupId: string,
	userId: string,
): Promise<RemoveMemberResponse> {
	const me = await fetchAuthUser(accessToken);

	const { row, members } = await requireMember(groupId, me.id);
	const isAdmin = row.createdBy === me.id;
	const targetIsAdmin = row.createdBy === userId;
	if (targetIsAdmin && !isAdmin) {
		throw ApiError.forbidden('Only the group admin can remove the admin');
	}

	await withAdminDb((db) => removeMember(db, groupId, userId));
	if (targetIsAdmin) {
		await withAdminDb((db) => deleteGroupRow(db, groupId));
		announceGroupDeleted(row, members);
	} else {
		announceMemberRemoved(row, members, userId, me.id);
	}
	return { removed: true };
}

/**
 * EN: Deletes the whole group with its messages as admin.
 * ES: Elimina el grupo entero con sus mensajes como admin.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @returns EN: Deletion confirmation. / ES: Confirmación de borrado.
 */
export async function deleteGroup(
	accessToken: string,
	groupId: string,
): Promise<DeleteGroupResponse> {
	const me = await fetchAuthUser(accessToken);

	const { row, members } = await requireMember(groupId, me.id);
	if (row.createdBy !== me.id) {
		throw ApiError.forbidden('Only the group admin can delete the group');
	}

	await withAdminDb((db) => deleteGroupRow(db, groupId));
	announceGroupDeleted(row, members);
	return { deleted: true };
}

/**
 * EN: Announces group deletion to connected members.
 * ES: Anuncia el borrado del grupo a los miembros conectados.
 * @param row EN: Group row. / ES: Fila del grupo.
 * @param memberIds EN: Ids of members to notify. / ES: Identificadores de miembros a avisar.
 * @returns EN: Nothing. / ES: Nada.
 */
function announceGroupDeleted(row: GroupRow, memberIds: string[]): void {
	publishGroupDeleted({
		groupId: row.id,
		name: row.name,
		memberIds,
	});
}

/**
 * EN: Announces a member addition to old members and the newcomer.
 * ES: Anuncia la entrada de un miembro a los anteriores y al nuevo.
 * @param row EN: Group row. / ES: Fila del grupo.
 * @param memberIds EN: Updated member ids. / ES: Identificadores actualizados.
 * @param userId EN: Id of the added user. / ES: Identificador del usuario añadido.
 * @param addedBy EN: Id of the inviter. / ES: Identificador de quien invita.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Announces a member removal to remaining members and the leaver.
 * ES: Anuncia la salida de un miembro a los que quedan y al que se va.
 * @param row EN: Group row. / ES: Fila del grupo.
 * @param memberIds EN: Member ids before removal. / ES: Identificadores antes de la salida.
 * @param userId EN: Id of the removed user. / ES: Identificador del usuario sacado.
 * @param removedBy EN: Id of who removed them. / ES: Identificador de quien lo saca.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Returns the group message history paginated by cursor.
 * ES: Devuelve el historial de mensajes del grupo paginado por cursor.
 * @param accessToken EN: Bearer token of the requester. / ES: Token portador de quien pide.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @param query EN: Pagination query. / ES: Consulta de paginación.
 * @returns EN: Message history. / ES: Historial de mensajes.
 */
export async function getGroupHistory(
	accessToken: string,
	groupId: string,
	query: ChatHistoryQuery,
): Promise<ChatHistoryResponse> {
	const me = await fetchAuthUser(accessToken);

	await requireMember(groupId, me.id);
	return {
		messages: await withUserDb(me.id, (db) =>
			listGroupMessages(db, groupId, query),
		),
	};
}

/**
 * EN: Requires membership, throwing 404 otherwise, with row and members.
 * ES: Exige membresía, o lanza 404, con fila y miembros.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @param userId EN: Id of the user. / ES: Identificador del usuario.
 * @returns EN: Group row plus member ids on membership; throws 404 otherwise. / ES: Fila más ids si es miembro; lanza 404 en otro caso.
 */
async function requireMember(
	groupId: string,
	userId: string,
): Promise<{ row: GroupRow; members: string[] }> {
	const row = await withUserDb(userId, (db) => getGroupRow(db, groupId));
	if (!row) throw ApiError.notFound('Group not found');
	const members = await withAdminDb((db) => listMembers(db, groupId));
	if (!members.includes(userId)) {
		throw ApiError.notFound('Group not found');
	}
	return { row, members };
}

/**
 * EN: Converts a group row plus members into the public model.
 * ES: Convierte una fila de grupo más miembros en el modelo público.
 * @param row EN: Group row. / ES: Fila del grupo.
 * @param members EN: Enriched members. / ES: Miembros enriquecidos.
 * @returns EN: Public chat group. / ES: Grupo de chat público.
 */
function toChatGroup(row: GroupRow, members: User[]): ChatGroup {
	return {
		id: row.id,
		name: row.name,
		members,
		adminId: row.createdBy,
		createdAt: row.createdAt,
	};
}
