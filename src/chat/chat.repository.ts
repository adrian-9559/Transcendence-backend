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

/** Guarda un mensaje 1:1. */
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
	db: Db,
	firstId: string,
	secondId: string,
	query: ChatHistoryQuery,
): Promise<ChatMessage[]> {
	// Par ordenado para usar messages_conversation_idx; el tope `before`
	// (siempre presente: por defecto "ahora") permite que RLS + índice
	// resuelvan sin escanear.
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
 * Último mensaje de la conversación, o null si el hilo está vacío.
 * Reutiliza el historial con `limit: 1`: misma query, mismo orden.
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
 * Guarda un mensaje de grupo (destino = grupo, sin recipient). La RLS
 * exige que el emisor sea miembro; si no, el insert falla.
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
 * Historial de un grupo, en ascendente para pintarlo directo. Igual
 * que `listMessages` pero filtrando por `group_id` (usa
 * messages_group_idx): se lee en descendente y se invierte al salir
 * para que `limit` corte por el final del hilo, no por su comienzo.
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
 * El cursor `before` es una fecha ISO; la columna es `timestamptz`.
 * Se convierte a `Date` para que el driver la mande con su tipo y no
 * como texto.
 */
function beforeDate(query: ChatHistoryQuery): Date {
	return query.before ? new Date(query.before) : new Date();
}

/** La fecha de la tabla es un `Date`; el modelo público, una cadena ISO. */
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

export function toChatMessage(row: MessageRow): ChatMessage {
	return {
		id: row.id,
		from: row.senderId,
		// El CHECK de la tabla garantiza que hay exactamente un destino.
		to: (row.recipientId ?? row.groupId) as string,
		body: row.body,
		at: row.createdAt,
	};
}

/**
 * Traduce errores de Postgres a nuestro formato, sin filtrar detalles
 * del motor. Un 401/403 es token inválido (la RLS lo rechaza).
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
