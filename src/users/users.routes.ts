import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { parseBearerToken } from '../common/middleware/require-auth';
import { userIdParamSchema, userSearchQuerySchema } from '../models';
import type { PublicUser, UserSearchResponse } from '../models';
import { getPublicPilot, searchUsers } from './users.service';

export const usersRouter = Router();

/**
 * `GET /api/users?search=&limit=` — busca usuarios por nombre o email
 * para descubrir a quién añadir como amigo. Sin resultados responde
 * 200 con `users: []`, nunca 404: una búsqueda vacía es normal, no un
 * error. Se excluye siempre al propio usuario.
 */
usersRouter.get(
	'/',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const query = parseOrThrow(userSearchQuerySchema, req.query);
		sendOk<UserSearchResponse>(res, await searchUsers(token, query));
	}),
);

/**
 * `GET /api/users/:id` — perfil público de un piloto: sin correo ni
 * datos privados. UUID inválido → 400; piloto inexistente → 404.
 */
usersRouter.get(
	'/:id',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { id } = parseOrThrow(userIdParamSchema, req.params);
		sendOk<PublicUser>(res, await getPublicPilot(token, id));
	}),
);
