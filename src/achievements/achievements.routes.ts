import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseBearerToken } from '../common/middleware/require-auth';
import type { AchievementsListResponse } from '../models';
import { listAchievements } from './achievements.service';

export const achievementsRouter = Router();

/**
 * `GET /api/achievements` — catálogo activo con el progreso del
 * portador del token encima (`value: 0` donde no hay fila).
 * Sin logros activos → `200` con `achievements: []`.
 */
achievementsRouter.get(
	'/',
	asyncHandler(
		/**
		 * EN: Returns the active catalog with the bearer progress on top.
		 * ES: Devuelve el catálogo activo con el progreso del portador encima.
		 * @param req EN: Express request with the bearer token. / ES: Petición Express con el token del portador.
		 * @param res EN: Express response sent with status 200. / ES: Respuesta Express enviada con estado 200.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			sendOk<AchievementsListResponse>(res, await listAchievements(token));
		},
	),
);
