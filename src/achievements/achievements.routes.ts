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
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		sendOk<AchievementsListResponse>(res, await listAchievements(token));
	}),
);
