import { and, eq } from 'drizzle-orm';
import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import { groupMembers, groups } from '../database/schema';
import type { Db } from '../database/client';

/**
 * Acceso a `groups` + `group_members`.
 *
 * Las lecturas de grupo van con el rol del usuario (la RLS lo limita a
 * sus grupos). Las escrituras de miembros y el borrado del grupo van
 * con `service_role`, tras comprobar en la app que quien pide es
 * miembro: la RLS no expresa "invitado por un miembro".
 */

/** Fila de `groups` con los nombres del esquema de TypeScript. */
export interface GroupRow {
	id: string;
	name: string;
	createdBy: string | null;
	createdAt: string;
}

/**
 * EN: Creates a group row with the given creator.
 * ES: Crea una fila de grupo con el creador indicado.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param name EN: Group name. / ES: Nombre del grupo.
 * @param createdBy EN: Id of the creator. / ES: Identificador del creador.
 * @returns EN: Created group row. / ES: Fila de grupo creada.
 */
export async function createGroupRow(
	db: Db,
	name: string,
	createdBy: string,
): Promise<GroupRow> {
	try {
		const rows = await db.insert(groups).values({ name, createdBy }).returning({
			id: groups.id,
			name: groups.name,
			createdBy: groups.createdBy,
			createdAt: groups.createdAt,
		});
		const row = rows[0];
		if (!row) throw ApiError.internal('Database returned an empty group row');
		return toGroupRow(row);
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapGroupError(error, 'write');
	}
}

/**
 * EN: Lists group ids where the user is a member.
 * ES: Lista ids de grupos donde el usuario es miembro.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param userId EN: Id of the user. / ES: Identificador del usuario.
 * @returns EN: Group ids. / ES: Identificadores de grupo.
 */
export async function listMyGroupIds(
	db: Db,
	userId: string,
): Promise<string[]> {
	try {
		const rows = await db
			.select({ groupId: groupMembers.groupId })
			.from(groupMembers)
			.where(eq(groupMembers.userId, userId));
		return rows.map((row) => row.groupId);
	} catch (error) {
		throw mapGroupError(error, 'list');
	}
}

/**
 * EN: Returns the group row by id or null.
 * ES: Devuelve la fila del grupo por id o nulo.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @returns EN: Group row or null. / ES: Fila de grupo o nulo.
 */
export async function getGroupRow(
	db: Db,
	groupId: string,
): Promise<GroupRow | null> {
	try {
		const rows = await db
			.select({
				id: groups.id,
				name: groups.name,
				createdBy: groups.createdBy,
				createdAt: groups.createdAt,
			})
			.from(groups)
			.where(eq(groups.id, groupId))
			.limit(1);
		const row = rows[0];
		return row ? toGroupRow(row) : null;
	} catch (error) {
		throw mapGroupError(error, 'read');
	}
}

/**
 * EN: Checks whether the user belongs to the group with one row.
 * ES: Comprueba si el usuario pertenece al grupo con una fila.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @param userId EN: Id of the user. / ES: Identificador del usuario.
 * @returns EN: True when member. / ES: Verdadero si es miembro.
 */
export async function isGroupMember(
	db: Db,
	groupId: string,
	userId: string,
): Promise<boolean> {
	try {
		const rows = await db
			.select({ groupId: groupMembers.groupId })
			.from(groupMembers)
			.where(
				and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)),
			)
			.limit(1);
		return rows.length > 0;
	} catch (error) {
		throw mapGroupError(error, 'read');
	}
}

/**
 * EN: Lists member ids of the group.
 * ES: Lista identificadores de miembros del grupo.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @returns EN: Member ids. / ES: Identificadores de miembros.
 */
export async function listMembers(db: Db, groupId: string): Promise<string[]> {
	try {
		const rows = await db
			.select({ userId: groupMembers.userId })
			.from(groupMembers)
			.where(eq(groupMembers.groupId, groupId));
		return rows.map((row) => row.userId);
	} catch (error) {
		throw mapGroupError(error, 'list');
	}
}

/**
 * EN: Adds members idempotently without duplicating pairs.
 * ES: Añade miembros de forma idempotente sin duplicar pares.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @param userIds EN: Ids of users to add. / ES: Identificadores a añadir.
 * @returns EN: Nothing. / ES: Nada.
 */
export async function addMembers(
	db: Db,
	groupId: string,
	userIds: string[],
): Promise<void> {
	if (userIds.length === 0) return;
	try {
		await db
			.insert(groupMembers)
			.values(userIds.map((userId) => ({ groupId, userId })))
			.onConflictDoNothing({
				target: [groupMembers.groupId, groupMembers.userId],
			});
	} catch (error) {
		throw mapGroupError(error, 'write');
	}
}

/**
 * EN: Removes one member row from the group.
 * ES: Borra una fila de miembro del grupo.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @param userId EN: Id of the user. / ES: Identificador del usuario.
 * @returns EN: Nothing. / ES: Nada.
 */
export async function removeMember(
	db: Db,
	groupId: string,
	userId: string,
): Promise<void> {
	try {
		await db
			.delete(groupMembers)
			.where(
				and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)),
			);
	} catch (error) {
		throw mapGroupError(error, 'write');
	}
}

/**
 * EN: Deletes the group by id.
 * ES: Borra el grupo por identificador.
 * @param db EN: Database client. / ES: Cliente de base de datos.
 * @param groupId EN: Id of the group. / ES: Identificador del grupo.
 * @returns EN: Nothing. / ES: Nada.
 */
export async function deleteGroup(db: Db, groupId: string): Promise<void> {
	try {
		await db.delete(groups).where(eq(groups.id, groupId));
	} catch (error) {
		throw mapGroupError(error, 'write');
	}
}

/**
 * EN: Converts a database row with Date into an ISO string row.
 * ES: Convierte una fila con Date en una fila con cadena ISO.
 * @param row EN: Database row. / ES: Fila de base de datos.
 * @returns EN: Group row. / ES: Fila de grupo.
 */
function toGroupRow(row: {
	id: string;
	name: string;
	createdBy: string | null;
	createdAt: Date;
}): GroupRow {
	return {
		id: row.id,
		name: row.name,
		createdBy: row.createdBy,
		createdAt: row.createdAt.toISOString(),
	};
}

/**
 * EN: Translates Postgres errors into our format.
 * ES: Traduce errores de Postgres a nuestro formato.
 * @param error EN: Unknown engine error. / ES: Error desconocido del motor.
 * @param operation EN: Operation being performed. / ES: Operación en curso.
 * @returns EN: API error. / ES: Error de API.
 */
export function mapGroupError(
	error: unknown,
	operation: 'read' | 'write' | 'list',
): ApiError {
	return mapDatabaseError(error, {
		label: 'Groups',
		operation,
		message: 'Groups are unavailable',
	});
}
