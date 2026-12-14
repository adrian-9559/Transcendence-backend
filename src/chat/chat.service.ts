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
 * EN: Returns the message history with one accepted friend.
 * ES: Devuelve el historial de mensajes con un amigo aceptado.
 * @param accessToken EN: Bearer token of the reader. / ES: Token bearer del lector.
 * @param friendId EN: Friend user id. / ES: Identificador del amigo.
 * @param query EN: Pagination cursor and limit. / ES: Cursor de paginación y límite.
 * @returns EN: History response with ascending messages. / ES: Respuesta con mensajes en ascendente.
 */
export async function getHistory(
	accessToken: string,
	friendId: string,
	query: ChatHistoryQuery,
): Promise<ChatHistoryResponse> {
	const me = await fetchAuthUser(accessToken);
	const messages = await withUserDb(
		me.id,
		/**
		 * EN: Loads the relation and reads the conversation history.
		 * ES: Carga la relación y lee el historial de la conversación.
		 * @param db EN: Database client with the user session. / ES: Cliente de base de datos con la sesión del usuario.
		 * @returns EN: Messages between both users. / ES: Mensajes entre ambos usuarios.
		 */
		async (db) => {
			const relation = await findBetween(db, me.id, friendId);
			if (!relation || relation.status !== 'accepted') {
				throw ApiError.notFound('No friendship with this user');
			}
			return listMessages(db, me.id, friendId, query);
		},
	);

	return { messages };
}

/**
 * EN: Returns one summary row per accepted friend with its latest message.
 * ES: Devuelve un resumen por amigo aceptado con su último mensaje.
 * @param accessToken EN: Bearer token of the reader. / ES: Token bearer del lector.
 * @returns EN: Conversations ordered by recency. / ES: Conversaciones ordenadas por recencia.
 */
export async function getConversations(
	accessToken: string,
): Promise<ConversationsResponse> {
	const me = await fetchAuthUser(accessToken);
	const rows = await withUserDb(
		me.id,
		/**
		 * EN: Lists friendship rows for the current user.
		 * ES: Lista las filas de amistad del usuario actual.
		 * @param db EN: Database client with the user session. / ES: Cliente de base de datos con la sesión del usuario.
		 * @returns EN: Friendship rows involving the user. / ES: Filas de amistad del usuario.
		 */
		(db) => listForUser(db, me.id),
	);

	const friendIds = [
		...new Set(
			rows
				.filter(
					/**
					 * EN: Keeps only accepted friendships.
					 * ES: Conserva solo las amistades aceptadas.
					 * @param row EN: Friendship row to check. / ES: Fila de amistad a comprobar.
					 * @returns EN: True for accepted rows. / ES: Verdadero para filas aceptadas.
					 */
					(row) => row.status === 'accepted',
				)
				.map(
					/**
					 * EN: Resolves the other side of a friendship row.
					 * ES: Resuelve el otro extremo de la fila de amistad.
					 * @param row EN: Friendship row to map. / ES: Fila de amistad a convertir.
					 * @returns EN: Friend user id. / ES: Identificador del amigo.
					 */
					(row) =>
						row.requesterId === me.id ? row.addresseeId : row.requesterId,
				),
		),
	];
	const peers = await enrichUsers(friendIds);
	const conversations: Conversation[] = await withUserDb(
		me.id,
		/**
		 * EN: Loads the latest message of every conversation.
		 * ES: Carga el último mensaje de cada conversación.
		 * @param db EN: Database client with the user session. / ES: Cliente de base de datos con la sesión del usuario.
		 * @returns EN: Peer rows paired with their latest message. / ES: Pares de amigo con su último mensaje.
		 */
		async (db) => {
			const withLast = await Promise.all(
				peers.map(
					/**
					 * EN: Pairs one peer with its latest message.
					 * ES: Empareja un amigo con su último mensaje.
					 * @param peer EN: Enriched peer profile. / ES: Perfil enriquecido del amigo.
					 * @returns EN: Peer with its latest message. / ES: Amigo con su último mensaje.
					 */
					async (peer) => ({
						peer,
						lastMessage: await latestMessage(db, me.id, peer.id),
					}),
				),
			);
			return withLast;
		},
	);
	conversations.sort(
		/**
		 * EN: Orders conversations by recency with empty threads last.
		 * ES: Ordena conversaciones por recencia con hilos vacíos al final.
		 * @param a EN: First conversation to compare. / ES: Primera conversación a comparar.
		 * @param b EN: Second conversation to compare. / ES: Segunda conversación a comparar.
		 * @returns EN: 0 when both threads are empty / 1 when only a is empty / -1 when only b is empty / recency comparison otherwise. / ES: 0 si ambos hilos están vacíos / 1 si solo a está vacío / -1 si solo b está vacío / comparación por recencia si no.
		 */
		(a, b) => {
			if (!a.lastMessage && !b.lastMessage) return 0;
			if (!a.lastMessage) return 1;
			if (!b.lastMessage) return -1;
			return b.lastMessage.at.localeCompare(a.lastMessage.at);
		},
	);
	return { conversations };
}
