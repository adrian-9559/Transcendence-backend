import { ApiError } from '../common/http/api-error';
import { fetchAuthUser } from '../auth/auth.service';
import { findBetween } from '../friends/friendships.repository';
import { getUserScopedClient } from '../supabase/supabase.client';
import type { ChatHistoryQuery, ChatHistoryResponse } from '../models';
import { listMessages } from './chat.repository';

/**
 * `GET /api/chat/:friendId/messages` — historial con ese usuario.
 * Solo entre amigos aceptados: cualquier otro caso es 404, sin
 * revelar nada (misma regla que `GET /api/friends/:userId`).
 */
export async function getHistory(
	accessToken: string,
	friendId: string,
	query: ChatHistoryQuery,
): Promise<ChatHistoryResponse> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const relation = await findBetween(scoped, me.id, friendId);

	if (!relation || relation.status !== 'accepted') {
		throw ApiError.notFound('No friendship with this user');
	}
	return { messages: await listMessages(scoped, me.id, friendId, query) };
}
