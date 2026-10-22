import { z } from 'zod';

/**
 * Chat 1:1 entre amigos por WebSocket (`GET /api/chat`) con historial
 * persistido en la tabla `messages`. Gemelo de sus CHECKs.
 */
export const chatBodySchema = z
	.string()
	.min(1, 'Message body must not be empty')
	.max(1000, 'Message body is too long (max 1000 characters)');

export interface ChatMessage {
	id: string;
	from: string;
	to: string;
	body: string;
	at: string;
}

const uuidSchema = z.string().uuid('must be a valid UUID');

/** Frame `auth`: primera y obligatoria tras conectar. */
export const chatAuthFrameSchema = z
	.object({ type: z.literal('auth'), token: z.string().min(1) })
	.strict();

/** Frame `send`: mensaje a un amigo. */
export const chatSendFrameSchema = z
	.object({ type: z.literal('send'), to: uuidSchema, body: chatBodySchema })
	.strict();

export type ChatSendFrame = z.infer<typeof chatSendFrameSchema>;

/** Frames que envía el servidor. */
export interface ChatSentFrame {
	type: 'sent';
	to: string;
	id: string;
	at: string;
}

export interface ChatMessageFrame {
	type: 'message';
	id: string;
	from: string;
	to: string;
	body: string;
	at: string;
}

/**
 * Frame `presence`: la lista entera de quien tiene el chat abierto.
 * Va al socket que acaba de autenticar, y es la única forma de que un
 * cliente sepa algo a la vez de todos los demás.
 */
export interface ChatPresenceFrame {
	type: 'presence';
	online: string[];
}

/**
 * Frame `presence_changed`: un piloto ha abierto el chat o lo ha
 * cerrado. Va a todos los sockets abiertos.
 */
export interface ChatPresenceChangedFrame {
	type: 'presence_changed';
	userId: string;
	online: boolean;
}

/**
 * Frame `group_deleted`: el grupo ya no existe (lo eliminó su
 * administrador, o se disolvió al salir él). Lo reciben los sockets de
 * sus miembros para cerrar la conversación en la UI.
 */
export interface ChatGroupDeletedFrame {
	type: 'group_deleted';
	groupId: string;
	name: string;
}

/**
 * Frame `member_added`: un miembro nuevo ha entrado en el grupo. Lo
 * reciben los sockets de los miembros (incluido el que entra): el
 * nuevo lo usa para abrir la conversación y el resto para actualizar
 * su lista de miembros.
 */
export interface ChatMemberAddedFrame {
	type: 'member_added';
	groupId: string;
	name: string;
	/** Miembro que acaba de entrar. */
	userId: string;
	/** Quien lo invitó (si se añadió solo, es él mismo). */
	addedBy: string;
}

/**
 * Frame `member_removed`: un miembro ha salido o ha sido expulsado del
 * grupo. Lo reciben los sockets de los miembros (incluido el que se va):
 * el expulsado cierra la conversación y el resto actualiza su lista.
 */
export interface ChatMemberRemovedFrame {
	type: 'member_removed';
	groupId: string;
	name: string;
	/** Miembro que se va o es expulsado. */
	userId: string;
	/** Quien lo sacó (si se va solo, es él mismo). */
	removedBy: string;
}

export interface ChatErrorFrame {
	type: 'error';
	// NOT_FRIENDS cubre "no puedes escribir aquí": sin amistad en 1:1
	// o sin pertenencia en grupo. El cliente sabe qué hilo abrió.
	code: 'BAD_FRAME' | 'UNAUTHORIZED' | 'NOT_FRIENDS' | 'INTERNAL_ERROR';
}

/**
 * Query de `GET /api/chat/:friendId/messages`: paginación por cursor
 * (`before` = created_at exclusivo, orden ascendente) con límite
 * acotado. Sin `before` devuelve los últimos.
 */
export const chatHistoryQuerySchema = z.object({
	// Con offset: Postgres devuelve `+00:00` en los `at` y el frontend
	// pagina reenviándolos tal cual; sin esto, ese cursor daría 400.
	before: z.iso.datetime({ offset: true }).optional(),
	limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ChatHistoryQuery = z.infer<typeof chatHistoryQuerySchema>;

export interface ChatHistoryResponse {
	messages: ChatMessage[];
}

/**
 * Una fila de `GET /api/chat/conversations`: el amigo y su último
 * mensaje, o null si el hilo está vacío (la fila nunca se omite).
 */
export interface Conversation {
	peer: import('./user.model').User;
	lastMessage: ChatMessage | null;
}

export interface ConversationsResponse {
	conversations: Conversation[];
}
