import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import { friendshipStatusSchema, type Friendship } from '../models';

export interface FriendshipRow {
	requester_id: string;
	addressee_id: string;
	status: string;
	created_at: string;
}

/**
 * Acceso a la tabla `friendships`. Toda operación usa un cliente con el
 * token del propio usuario, así que las políticas RLS lo limitan a las
 * filas donde participa aunque el filtro falle: defensa en profundidad.
 */
export async function listForUser(
	client: SupabaseClient,
	userId: string,
): Promise<FriendshipRow[]> {
	const { data, error } = await client
		.from('friendships')
		.select('requester_id, addressee_id, status, created_at')
		.or(`requester_id.eq.${userId},addressee_id.eq.${userId}`);

	if (error) throw mapFriendshipError(error, 'list');
	return data ?? [];
}

/**
 * La fila entre dos usuarios en cualquier dirección, o null si no hay
 * relación. La PK del par garantiza que como mucho hay una.
 */
export async function findBetween(
	client: SupabaseClient,
	firstId: string,
	secondId: string,
): Promise<FriendshipRow | null> {
	const { data, error } = await client
		.from('friendships')
		.select('requester_id, addressee_id, status, created_at')
		.or(
			`and(requester_id.eq.${firstId},addressee_id.eq.${secondId}),` +
				`and(requester_id.eq.${secondId},addressee_id.eq.${firstId})`,
		)
		.maybeSingle();

	if (error) throw mapFriendshipError(error, 'read');
	return data ?? null;
}

export async function createPending(
	client: SupabaseClient,
	requesterId: string,
	addresseeId: string,
): Promise<FriendshipRow> {
	const { data, error } = await client
		.from('friendships')
		.insert({ requester_id: requesterId, addressee_id: addresseeId })
		.select('requester_id, addressee_id, status, created_at')
		.single();

	if (error) throw mapFriendshipError(error, 'write');
	if (!data)
		throw ApiError.internal('Supabase returned an empty friendship row');
	return data;
}

/**
 * Acepta la solicitud pendiente. Solo el destinatario puede (lo impone
 * la política RLS): el filtro incluye `status = pending` para que un
 * accept repetido no toque `updated_at` ni finja trabajo.
 */
export async function acceptAsAddressee(
	client: SupabaseClient,
	requesterId: string,
	addresseeId: string,
): Promise<FriendshipRow> {
	const { data, error } = await client
		.from('friendships')
		.update({ status: 'accepted', updated_at: new Date().toISOString() })
		.eq('requester_id', requesterId)
		.eq('addressee_id', addresseeId)
		.eq('status', 'pending')
		.select('requester_id, addressee_id, status, created_at')
		.single();

	if (error) throw mapFriendshipError(error, 'write');
	if (!data)
		throw ApiError.internal('Supabase returned an empty friendship row');
	return data;
}

/** Borra la fila en cualquier dirección. Idempotente: si no hay fila, éxito. */
export async function removeBetween(
	client: SupabaseClient,
	firstId: string,
	secondId: string,
): Promise<void> {
	const { error } = await client
		.from('friendships')
		.delete()
		.or(
			`and(requester_id.eq.${firstId},addressee_id.eq.${secondId}),` +
				`and(requester_id.eq.${secondId},addressee_id.eq.${firstId})`,
		);

	if (error) throw mapFriendshipError(error, 'write');
}

export function toFriendship(row: FriendshipRow): Friendship {
	const status = friendshipStatusSchema.safeParse(row.status);
	return {
		status: status.success ? status.data : 'pending',
		createdAt: row.created_at,
	};
}

/**
 * Traduce errores PostgREST a nuestro formato. Los códigos que delatan
 * colisiones o FK ausente se traducen en el servicio, donde hay
 * contexto; aquí solo viaja lo genérico sin filtrar detalles del motor.
 */
export function mapFriendshipError(
	error: { code?: string; status?: number; message?: string },
	operation: 'list' | 'read' | 'write',
): ApiError {
	logger.warn(
		`Friendships ${operation} rejected (code=${error.code ?? 'unknown'}, status=${error.status ?? '-'})`,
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
	return ApiError.internal('Friends are unavailable');
}
