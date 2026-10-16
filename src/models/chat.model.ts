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
