import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import type { ChatHistoryQuery, ChatMessage } from '../models';

export interface MessageRow {
	id: string;
	sender_id: string;
	recipient_id: string | null;
	group_id: string | null;
	body: string;
	created_at: string;
}

/**
 * Acceso a la tabla `messages`. Toda operación usa un cliente con el
 * token del propio usuario, así que las políticas RLS lo limitan a
 * conversaciones donde participa aunque el filtro falle: defensa en
 * profundidad, igual que en friendships.
 */
export async function saveMessage(
	client: SupabaseClient,
	senderId: string,
	recipientId: string,
	body: string,
): Promise<ChatMessage> {
	const { data, error } = await client
		.from('messages')
		.insert({ sender_id: senderId, recipient_id: recipientId, body })
		.select('id, sender_id, recipient_id, group_id, body, created_at')
		.single();

	if (error) throw mapChatError(error, 'write');
	if (!data) throw ApiError.internal('Supabase returned an empty message row');
	return toChatMessage(data);
}

/**
 * Historial de la conversación entre dos usuarios, en ascendente para
 * pintarlo directo. Con `before` devuelve los anteriores a ese
 * instante (paginación); sin él, los últimos `limit`.
 *
 * Siempre se lee en descendente y se invierte al salir: con ascendente
 * + limit, el corte caería sobre los más antiguos en vez de sobre los
 * últimos (y también fallaría la página `before` cuando hay más de
 * `limit` mensajes por detrás del cursor).
 */
export async function listMessages(
	client: SupabaseClient,
	firstId: string,
	secondId: string,
	query: ChatHistoryQuery,
): Promise<ChatMessage[]> {
	// Par ordenado para usar messages_conversation_idx; el tope `before`
	// (siempre presente: por defecto "ahora") permite que RLS + índice
	// resuelvan sin escanear.
	const [low, high] =
		firstId < secondId ? [firstId, secondId] : [secondId, firstId];
	const { data, error } = await client
		.from('messages')
		.select('id, sender_id, recipient_id, body, created_at')
		.or(
			`and(sender_id.eq.${low},recipient_id.eq.${high}),` +
				`and(sender_id.eq.${high},recipient_id.eq.${low})`,
		)
		.lt('created_at', query.before ?? new Date().toISOString())
		.order('created_at', { ascending: false })
		.limit(query.limit);

	if (error) throw mapChatError(error, 'read');
	return ((data ?? []) as MessageRow[]).map(toChatMessage).reverse();
}

/**
 * Último mensaje de la conversación, o null si el hilo está vacío.
 * Reutiliza el historial con `limit: 1`: misma query, mismo orden.
 */
export async function latestMessage(
	client: SupabaseClient,
	firstId: string,
	secondId: string,
): Promise<ChatMessage | null> {
	const messages = await listMessages(client, firstId, secondId, { limit: 1 });
	return messages.length > 0 ? messages[0] : null;
}

/**
 * Guarda un mensaje de grupo (destino = grupo, sin recipient). La RLS
 * exige que el emisor sea miembro; si no, el insert falla.
 */
export async function saveGroupMessage(
	client: SupabaseClient,
	senderId: string,
	groupId: string,
	body: string,
): Promise<ChatMessage> {
	const { data, error } = await client
		.from('messages')
		.insert({ sender_id: senderId, group_id: groupId, body })
		.select('id, sender_id, recipient_id, group_id, body, created_at')
		.single();

	if (error) throw mapChatError(error, 'write');
	if (!data) throw ApiError.internal('Supabase returned an empty message row');
	return toChatMessage(data);
}

/**
 * Historial de un grupo, en ascendente para pintarlo directo. Igual
 * que `listMessages` pero filtrando por `group_id` (usa
 * messages_group_idx): se lee en descendente y se invierte al salir
 * para que `limit` corte por el final del hilo, no por su comienzo.
 */
export async function listGroupMessages(
	client: SupabaseClient,
	groupId: string,
	query: ChatHistoryQuery,
): Promise<ChatMessage[]> {
	const { data, error } = await client
		.from('messages')
		.select('id, sender_id, recipient_id, group_id, body, created_at')
		.eq('group_id', groupId)
		.lt('created_at', query.before ?? new Date().toISOString())
		.order('created_at', { ascending: false })
		.limit(query.limit);

	if (error) throw mapChatError(error, 'read');
	return ((data ?? []) as MessageRow[]).map(toChatMessage).reverse();
}

export function toChatMessage(row: MessageRow): ChatMessage {
	return {
		id: row.id,
		from: row.sender_id,
		// El CHECK de la tabla garantiza que hay exactamente un destino.
		to: (row.recipient_id ?? row.group_id) as string,
		body: row.body,
		at: row.created_at,
	};
}

/**
 * Traduce errores PostgREST a nuestro formato, sin filtrar detalles
 * del motor. Un 401/403 es token inválido (RLS lo rechaza).
 */
export function mapChatError(
	error: { code?: string; status?: number; message?: string },
	operation: 'read' | 'write',
): ApiError {
	logger.warn(
		`Chat ${operation} rejected (code=${error.code ?? 'unknown'}, status=${error.status ?? '-'})`,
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
	return ApiError.internal('Chat is unavailable');
}
