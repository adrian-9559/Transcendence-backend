import { Router } from 'express';
import { fetchAuthUser } from '../auth/auth.service';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseBearerToken } from '../common/middleware/require-auth';
import type { RaceTokenResponse } from './race.types';

export const raceRouter = Router();

/**
 * `GET /api/race/token` — valida el access token del portador y lo
 * devuelve tal cual para que el cliente lo mande en el primer frame
 * del WebSocket (`{t:"auth", token}`). Un WebSocket no puede llevar
 * cabeceras, así que el token viaja en el frame; aquí solo se
 * comprueba que sigue siendo válido antes de entregarlo.
 */
raceRouter.get(
	'/token',
	asyncHandler(
		/**
		 * EN: Handles GET /api/race/token for the authenticated user.
		 * ES: Atiende GET /api/race/token del usuario autenticado.
		 * @param req EN: Express request with the bearer token. / ES: Petición Express con el token bearer.
		 * @param res EN: Express response with the validated token. / ES: Respuesta Express con el token validado.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			await fetchAuthUser(token);
			sendOk<RaceTokenResponse>(res, { token });
		},
	),
);
