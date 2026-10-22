import { ApiError } from '../common/http/api-error';
import { fetchAuthUser } from '../auth/auth.service';
import { enrichUsers } from '../friends/friends.service';
import { findBetween, listForUser } from '../friends/friendships.repository';
import { withUserDb } from '../database/client';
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
	const messages = await withUserDb(me.id, async (db) => {
		const relation = await findBetween(db, me.id, friendId);
		if (!relation || relation.status !== 'accepted') {
			throw ApiError.notFound('No friendship with this user');
		}
		return listMessages(db, me.id, friendId, query);
	});

	return { messages };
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
	const rows = await withUserDb(me.id, (db) => listForUser(db, me.id));

	const friendIds = [
		...new Set(
			rows
				.filter((row) => row.status === 'accepted')
				.map((row) =>
					row.requesterId === me.id ? row.addresseeId : row.requesterId,
				),
		),
	];
	const peers = await enrichUsers(friendIds);
	// Un solo transaction para el último mensaje de cada hilo: una
	// transacción por hilo multiplicaría los viajes por la latencia.
	const conversations: Conversation[] = await withUserDb(me.id, async (db) => {
		const withLast = await Promise.all(
			peers.map(async (peer) => ({
				peer,
				lastMessage: await latestMessage(db, me.id, peer.id),
			})),
		);
		return withLast;
	});
	conversations.sort((a, b) => {
		if (!a.lastMessage && !b.lastMessage) return 0;
		if (!a.lastMessage) return 1;
		if (!b.lastMessage) return -1;
		return b.lastMessage.at.localeCompare(a.lastMessage.at);
	});
	return { conversations };
}
