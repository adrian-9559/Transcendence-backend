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
 * ¿Pertenece el usuario al grupo? Lectura mínima (una fila) para las
 * comprobaciones de escritura: enviar al grupo e historial.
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
 * Añade miembros al grupo. Idempotente: quien ya estaba no se toca
 * (la PK del par lo impide duplicar).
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

export async function deleteGroup(db: Db, groupId: string): Promise<void> {
	try {
		await db.delete(groups).where(eq(groups.id, groupId));
	} catch (error) {
		throw mapGroupError(error, 'write');
	}
}

/** La fecha de la tabla es un `Date`; el modelo público, una cadena ISO. */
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
 * Traduce errores de Postgres a nuestro formato, sin filtrar detalles
 * del motor. Los 404 de "no es miembro / no existe" los decide el
 * servicio con contexto; aquí solo viaja lo genérico.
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
