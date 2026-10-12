import { ApiError } from '../common/http/api-error';
import { fetchAuthUser } from '../auth/auth.service';
import { enrichUsers } from '../friends/friends.service';
import { findBetween, listForUser } from '../friends/friendships.repository';
import { getUserScopedClient } from '../supabase/supabase.client';
import type {
	ChatHistoryQuery,
	ChatHistoryResponse,
	Conversation,
	ConversationsResponse,
} from '../models';
import { latestMessage, listMessages } from './chat.repository';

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

/**
 * `GET /api/chat/conversations` — un resumen por amigo aceptado con su
 * último mensaje (null si el hilo está vacío, sin omitir la fila).
 * Ordenado por recencia: hilos vacíos al final. Sustituye N llamadas
 * al historial por una sola.
 */
export async function getConversations(
	accessToken: string,
): Promise<ConversationsResponse> {
	const me = await fetchAuthUser(accessToken);
	const scoped = getUserScopedClient(accessToken);
	const rows = await listForUser(scoped, me.id);

	const friendIds = [
		...new Set(
			rows
				.filter((row) => row.status === 'accepted')
				.map((row) =>
					row.requester_id === me.id ? row.addressee_id : row.requester_id,
				),
		),
	];
	const peers = await enrichUsers(friendIds);
	const conversations: Conversation[] = await Promise.all(
		peers.map(async (peer) => ({
			peer,
			lastMessage: await latestMessage(scoped, me.id, peer.id),
		})),
	);
	conversations.sort((a, b) => {
		if (!a.lastMessage && !b.lastMessage) return 0;
		if (!a.lastMessage) return 1;
		if (!b.lastMessage) return -1;
		return b.lastMessage.at.localeCompare(a.lastMessage.at);
	});
	return { conversations };
}
