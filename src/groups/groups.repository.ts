import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';

export interface GroupRow {
	id: string;
	name: string;
	created_by: string | null;
	created_at: string;
}

export interface GroupMemberRow {
	group_id: string;
	user_id: string;
}

/**
 * Acceso a `groups` + `group_members`. Lecturas con el token del
 * propio usuario (RLS lo limita a sus grupos); escrituras de miembros
 * y borrado con service_role tras comprobar en la app que quien pide
 * es miembro (RLS no expresa "invitado por un miembro").
 */
export async function createGroupRow(
	client: SupabaseClient,
	name: string,
	createdBy: string,
): Promise<GroupRow> {
	const { data, error } = await client
		.from('groups')
		.insert({ name, created_by: createdBy })
		.select('id, name, created_by, created_at')
		.single();

	if (error) throw mapGroupError(error, 'write');
	if (!data) throw ApiError.internal('Supabase returned an empty group row');
	return data;
}

export async function listMyGroupIds(
	client: SupabaseClient,
	userId: string,
): Promise<string[]> {
	const { data, error } = await client
		.from('group_members')
		.select('group_id')
		.eq('user_id', userId);

	if (error) throw mapGroupError(error, 'list');
	return ((data ?? []) as { group_id: string }[]).map((row) => row.group_id);
}

export async function getGroupRow(
	client: SupabaseClient,
	groupId: string,
): Promise<GroupRow | null> {
	const { data, error } = await client
		.from('groups')
		.select('id, name, created_by, created_at')
		.eq('id', groupId)
		.maybeSingle();

	if (error) throw mapGroupError(error, 'read');
	return data ?? null;
}

/**
 * ¿Pertenece el usuario al grupo? Lectura mínima (una fila) para las
 * comprobaciones de escritura: enviar al grupo e historial.
 */
export async function isGroupMember(
	client: SupabaseClient,
	groupId: string,
	userId: string,
): Promise<boolean> {
	const { data, error } = await client
		.from('group_members')
		.select('group_id')
		.eq('group_id', groupId)
		.eq('user_id', userId)
		.maybeSingle();

	if (error) throw mapGroupError(error, 'read');
	return data !== null;
}

export async function listMembers(
	client: SupabaseClient,
	groupId: string,
): Promise<string[]> {
	const { data, error } = await client
		.from('group_members')
		.select('user_id')
		.eq('group_id', groupId);

	if (error) throw mapGroupError(error, 'read');
	return ((data ?? []) as { user_id: string }[]).map((row) => row.user_id);
}

export async function addMembers(
	client: SupabaseClient,
	groupId: string,
	userIds: string[],
): Promise<void> {
	const { error } = await client.from('group_members').upsert(
		userIds.map((userId) => ({ group_id: groupId, user_id: userId })),
		{ onConflict: 'group_id,user_id' },
	);

	if (error) throw mapGroupError(error, 'write');
}

export async function removeMember(
	client: SupabaseClient,
	groupId: string,
	userId: string,
): Promise<void> {
	const { error } = await client
		.from('group_members')
		.delete()
		.eq('group_id', groupId)
		.eq('user_id', userId);

	if (error) throw mapGroupError(error, 'write');
}

export async function deleteGroup(
	client: SupabaseClient,
	groupId: string,
): Promise<void> {
	const { error } = await client.from('groups').delete().eq('id', groupId);

	if (error) throw mapGroupError(error, 'write');
}

/**
 * Traduce errores PostgREST a nuestro formato, sin filtrar detalles
 * del motor. Los 404 de "no es miembro / no existe" los decide el
 * servicio con contexto; aquí solo viaja lo genérico.
 */
export function mapGroupError(
	error: { code?: string; status?: number; message?: string },
	operation: 'list' | 'read' | 'write',
): ApiError {
	logger.warn(
		`Groups ${operation} rejected (code=${error.code ?? 'unknown'}, status=${error.status ?? '-'})`,
	);

	if (error.status === 401 || error.status === 403) {
		return ApiError.unauthorized('Invalid or expired token');
	}
	if (error.status === 429) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	if (error.status && error.status >= 500) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	return ApiError.internal('Groups are unavailable');
}
