import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { parseBearerToken } from '../common/middleware/require-auth';
import {
	addFriendSchema,
	friendIdParamSchema,
	type FriendsListResponse,
	type FriendshipResponse,
	type RemoveFriendResponse,
} from '../models';
import {
	acceptFriend,
	addFriend,
	getFriendship,
	listFriends,
	removeFriend,
} from './friends.service';

export const friendsRouter = Router();

/**
 * `GET /api/friends` — amigos aceptados más solicitudes entrantes y
 * salientes del portador del token, cada grupo con perfiles completos.
 * Sin query params, por convención del repo.
 */
friendsRouter.get(
	'/',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		sendOk<FriendsListResponse>(res, await listFriends(token));
	}),
);

/**
 * `GET /api/friends/:userId` — la relación con ese usuario, si existe.
 * UUID inválido → 400; sin relación → 404.
 */
friendsRouter.get(
	'/:userId',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { userId } = parseOrThrow(friendIdParamSchema, req.params);
		sendOk<FriendshipResponse>(res, await getFriendship(token, userId));
	}),
);

/**
 * `POST /api/friends` — envía una solicitud (`{ friendId }`). Responde
 * 201 al crearla; si ya existía una entrante de ese usuario, la acepta
 * directamente y responde 200. A uno mismo → 400; ya amigos o ya
 * enviada → 409; destino inexistente → 404.
 */
friendsRouter.post(
	'/',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { friendId } = parseOrThrow(addFriendSchema, req.body);
		const { response, created } = await addFriend(token, friendId);
		sendOk<FriendshipResponse>(res, response, created ? 201 : 200);
	}),
);

/**
 * `POST /api/friends/:userId/accept` — acepta la solicitud entrante de
 * ese usuario. Cualquier otro caso es 404, sin revelar nada.
 */
friendsRouter.post(
	'/:userId/accept',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { userId } = parseOrThrow(friendIdParamSchema, req.params);
		sendOk<FriendshipResponse>(res, await acceptFriend(token, userId));
	}),
);

/**
 * `DELETE /api/friends/:userId` — rechaza, cancela o deshace la
 * amistad. Idempotente: sin fila se responde éxito igual.
 */
friendsRouter.delete(
	'/:userId',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { userId } = parseOrThrow(friendIdParamSchema, req.params);
		sendOk<RemoveFriendResponse>(res, await removeFriend(token, userId));
	}),
);
