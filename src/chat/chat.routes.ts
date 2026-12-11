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
	asyncHandler(
		/**
		 * EN: Handles GET /api/chat/conversations for the authenticated user.
		 * ES: Atiende GET /api/chat/conversations del usuario autenticado.
		 * @param req EN: Express request with the bearer token. / ES: Petición Express con el token bearer.
		 * @param res EN: Express response for the conversations payload. / ES: Respuesta Express con las conversaciones.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			sendOk<ConversationsResponse>(res, await getConversations(token));
		},
	),
);

/**
 * `GET /api/chat/:userId/messages` — historial de la conversación,
 * en ascendente y paginado por cursor (`?before=<iso>&limit=<1-100>`,
 * defecto 50 últimos). Solo entre amigos aceptados; si no, 404.
 */
chatRouter.get(
	'/:userId/messages',
	asyncHandler(
		/**
		 * EN: Handles GET /api/chat/:userId/messages for one friendship.
		 * ES: Atiende GET /api/chat/:userId/messages de una amistad.
		 * @param req EN: Express request with params and query. / ES: Petición Express con parámetros y query.
		 * @param res EN: Express response for the history payload. / ES: Respuesta Express con el historial.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const { userId: friendId } = parseOrThrow(
				friendIdParamSchema,
				req.params,
			);
			const query = parseOrThrow(chatHistoryQuerySchema, req.query);
			sendOk<ChatHistoryResponse>(
				res,
				await getHistory(token, friendId, query),
			);
		},
	),
);
