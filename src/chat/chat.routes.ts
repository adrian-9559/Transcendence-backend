import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { parseBearerToken } from '../common/middleware/require-auth';
import {
	chatHistoryQuerySchema,
	friendIdParamSchema,
	type ChatHistoryResponse,
	type ConversationsResponse,
} from '../models';
import { getConversations, getHistory } from './chat.service';

export const chatRouter = Router();

/**
 * `GET /api/chat/conversations` — un resumen por amigo aceptado con su
 * último mensaje (null si el hilo está vacío). Ordenado por recencia,
 * vacíos al final. Se declara antes de `/:userId/messages` para que la
 * ruta literal gane a la parametrizada.
 */
chatRouter.get(
	'/conversations',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		sendOk<ConversationsResponse>(res, await getConversations(token));
	}),
);

/**
 * `GET /api/chat/:userId/messages` — historial de la conversación,
 * en ascendente y paginado por cursor (`?before=<iso>&limit=<1-100>`,
 * defecto 50 últimos). Solo entre amigos aceptados; si no, 404.
 */
chatRouter.get(
	'/:userId/messages',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { userId: friendId } = parseOrThrow(friendIdParamSchema, req.params);
		const query = parseOrThrow(chatHistoryQuerySchema, req.query);
		sendOk<ChatHistoryResponse>(res, await getHistory(token, friendId, query));
	}),
);
