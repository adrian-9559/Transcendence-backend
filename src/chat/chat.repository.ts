import { and, desc, eq, lt, or } from 'drizzle-orm';
import { ApiError } from '../common/http/api-error';
import { mapDatabaseError } from '../database/errors';
import { messages } from '../database/schema';
import type { Db } from '../database/client';
import type { ChatHistoryQuery, ChatMessage } from '../models';

/**
 * Acceso a la tabla `messages`. Con el rol `authenticated` las
 * políticas RLS lo limitan a las conversaciones donde participa quien
 * pregunta, aunque el filtro falle: defensa en profundidad.
 */

/** Fila de `messages` con los nombres del esquema de TypeScript. */
export interface MessageRow {
	id: string;
	senderId: string;
	recipientId: string | null;
	groupId: string | null;
	body: string;
	createdAt: string;
}

/**
 * EN: Persists a direct message between two users.
 * ES: Guarda un mensaje directo entre dos usuarios.
 * @param db EN: Database client with the sender session. / ES: Cliente de base de datos con la sesión del emisor.
 * @param senderId EN: Sender user id. / ES: Identificador del usuario emisor.
 * @param recipientId EN: Recipient user id. / ES: Identificador del usuario destinatario.
 * @param body EN: Message body to store. / ES: Cuerpo del mensaje a guardar.
 * @returns EN: Stored message in public contract. / ES: Mensaje guardado en formato público.
 */
export async function saveMessage(
	db: Db,
	senderId: string,
	recipientId: string,
	body: string,
): Promise<ChatMessage> {
	try {
		const rows = await db
			.insert(messages)
			.values({ senderId, recipientId, body })
			.returning({
				id: messages.id,
				senderId: messages.senderId,
				recipientId: messages.recipientId,
				groupId: messages.groupId,
				body: messages.body,
				createdAt: messages.createdAt,
			});
		const row = rows[0];
		if (!row) throw ApiError.internal('Database returned an empty message row');
		return toChatMessage(toMessageRow(row));
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapChatError(error, 'write');
	}
}

/**
 * EN: Lists the conversation history between two users in ascending order.
 * ES: Lista el historial de la conversación entre dos usuarios en orden ascendente.
 * @param db EN: Database client with the reader session. / ES: Cliente de base de datos con la sesión del lector.
 * @param firstId EN: First participant user id. / ES: Identificador del primer participante.
 * @param secondId EN: Second participant user id. / ES: Identificador del segundo participante.
 * @param query EN: Pagination cursor and limit. / ES: Cursor de paginación y límite.
 * @returns EN: Messages ordered from oldest to newest. / ES: Mensajes ordenados de más antiguo a más nuevo.
 */
export async function listMessages(
	db: Db,
	firstId: string,
	secondId: string,
	query: ChatHistoryQuery,
): Promise<ChatMessage[]> {
	const [low, high] =
		firstId < secondId ? [firstId, secondId] : [secondId, firstId];
	try {
		const rows = await db
			.select({
				id: messages.id,
				senderId: messages.senderId,
				recipientId: messages.recipientId,
				groupId: messages.groupId,
				body: messages.body,
				createdAt: messages.createdAt,
			})
			.from(messages)
			.where(
				and(
					or(
						and(eq(messages.senderId, low), eq(messages.recipientId, high)),
						and(eq(messages.senderId, high), eq(messages.recipientId, low)),
					),
					lt(messages.createdAt, beforeDate(query)),
				),
			)
			.orderBy(desc(messages.createdAt))
			.limit(query.limit);

		return rows.map(toMessageRow).map(toChatMessage).reverse();
	} catch (error) {
		throw mapChatError(error, 'read');
	}
}

/**
 * EN: Returns the latest message of a conversation or null when empty.
 * ES: Devuelve el último mensaje de la conversación o null si está vacía.
 * @param db EN: Database client with the reader session. / ES: Cliente de base de datos con la sesión del lector.
 * @param firstId EN: First participant user id. / ES: Identificador del primer participante.
 * @param secondId EN: Second participant user id. / ES: Identificador del segundo participante.
 * @returns EN: Latest message or null for an empty thread. / ES: Último mensaje o null si el hilo está vacío.
 */
export async function latestMessage(
	db: Db,
	firstId: string,
	secondId: string,
): Promise<ChatMessage | null> {
	const history = await listMessages(db, firstId, secondId, { limit: 1 });
	return history.length > 0 ? history[0] : null;
}

/**
 * EN: Persists a message addressed to a group.
 * ES: Guarda un mensaje dirigido a un grupo.
 * @param db EN: Database client with the sender session. / ES: Cliente de base de datos con la sesión del emisor.
 * @param senderId EN: Sender user id. / ES: Identificador del usuario emisor.
 * @param groupId EN: Destination group id. / ES: Identificador del grupo destino.
 * @param body EN: Message body to store. / ES: Cuerpo del mensaje a guardar.
 * @returns EN: Stored message in public contract. / ES: Mensaje guardado en formato público.
 */
export async function saveGroupMessage(
	db: Db,
	senderId: string,
	groupId: string,
	body: string,
): Promise<ChatMessage> {
	try {
		const rows = await db
			.insert(messages)
			.values({ senderId, groupId, body })
			.returning({
				id: messages.id,
				senderId: messages.senderId,
				recipientId: messages.recipientId,
				groupId: messages.groupId,
				body: messages.body,
				createdAt: messages.createdAt,
			});
		const row = rows[0];
		if (!row) throw ApiError.internal('Database returned an empty message row');
		return toChatMessage(toMessageRow(row));
	} catch (error) {
		if (error instanceof ApiError) throw error;
		throw mapChatError(error, 'write');
	}
}

/**
 * EN: Lists a group history in ascending order.
 * ES: Lista el historial de un grupo en orden ascendente.
 * @param db EN: Database client with the reader session. / ES: Cliente de base de datos con la sesión del lector.
 * @param groupId EN: Group id to read. / ES: Identificador del grupo a leer.
 * @param query EN: Pagination cursor and limit. / ES: Cursor de paginación y límite.
 * @returns EN: Messages ordered from oldest to newest. / ES: Mensajes ordenados de más antiguo a más nuevo.
 */
export async function listGroupMessages(
	db: Db,
	groupId: string,
	query: ChatHistoryQuery,
): Promise<ChatMessage[]> {
	try {
		const rows = await db
			.select({
				id: messages.id,
				senderId: messages.senderId,
				recipientId: messages.recipientId,
				groupId: messages.groupId,
				body: messages.body,
				createdAt: messages.createdAt,
			})
			.from(messages)
			.where(
				and(
					eq(messages.groupId, groupId),
					lt(messages.createdAt, beforeDate(query)),
				),
			)
			.orderBy(desc(messages.createdAt))
			.limit(query.limit);

		return rows.map(toMessageRow).map(toChatMessage).reverse();
	} catch (error) {
		throw mapChatError(error, 'read');
	}
}

/**
 * EN: Resolves the `before` cursor to a Date for the timestamptz column.
 * ES: Convierte el cursor `before` a Date para la columna timestamptz.
 * @param query EN: History query with an optional ISO cursor. / ES: Consulta de historial con cursor ISO opcional.
 * @returns EN: Cursor date or now when absent. / ES: Fecha del cursor o ahora si no hay.
 */
function beforeDate(query: ChatHistoryQuery): Date {
	return query.before ? new Date(query.before) : new Date();
}

/**
 * EN: Converts a database row with Date into a MessageRow with ISO string.
 * ES: Convierte una fila con Date a MessageRow con cadena ISO.
 * @param row EN: Raw row with a Date timestamp. / ES: Fila cruda con marca de tiempo Date.
 * @returns EN: Row with an ISO date string. / ES: Fila con fecha en cadena ISO.
 */
function toMessageRow(row: {
	id: string;
	senderId: string;
	recipientId: string | null;
	groupId: string | null;
	body: string;
	createdAt: Date;
}): MessageRow {
	return {
		id: row.id,
		senderId: row.senderId,
		recipientId: row.recipientId,
		groupId: row.groupId,
		body: row.body,
		createdAt: row.createdAt.toISOString(),
	};
}

/**
 * EN: Maps a MessageRow to the public ChatMessage contract.
 * ES: Convierte un MessageRow al contrato público ChatMessage.
 * @param row EN: Internal message row. / ES: Fila interna del mensaje.
 * @returns EN: Public chat message. / ES: Mensaje de chat público.
 */
export function toChatMessage(row: MessageRow): ChatMessage {
	return {
		id: row.id,
		from: row.senderId,
		to: (row.recipientId ?? row.groupId) as string,
		body: row.body,
		at: row.createdAt,
	};
}

/**
 * EN: Translates database errors into public chat ApiErrors.
 * ES: Traduce errores de base de datos a ApiError públicos del chat.
 * @param error EN: Original unknown error. / ES: Error original desconocido.
 * @param operation EN: Failed operation kind. / ES: Tipo de operación fallida.
 * @returns EN: Public ApiError for the chat. / ES: ApiError público del chat.
 */
export function mapChatError(
	error: unknown,
	operation: 'read' | 'write',
): ApiError {
	return mapDatabaseError(error, {
		label: 'Chat',
		operation,
		message: 'Chat is unavailable',
	});
}
