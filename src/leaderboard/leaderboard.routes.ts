import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { parseBearerToken } from '../common/middleware/require-auth';
import { leaderboardQuerySchema, type LeaderboardResponse } from '../models';
import { getLeaderboard } from './leaderboard.service';

export const leaderboardRouter = Router();

/**
 * `GET /api/leaderboard?metric=&mode=&period=&from=&to=&scope=&limit=&offset=`
 * — ranking de los pilotos con las mismas condiciones que la página
 * pedida. Todos los filtros son opcionales: sin query devuelve el
 * ranking completo por puntuación acumulada.
 *
 * Query inválida (métrica desconocida, `period` junto a `from`/`to`,
 * `from` posterior a `to`, `limit` fuera de rango) → `400` con detalle
 * por campo. Sin token → `401`.
 */
leaderboardRouter.get(
	'/',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const query = parseOrThrow(leaderboardQuerySchema, req.query);
		sendOk<LeaderboardResponse>(res, await getLeaderboard(token, query));
	}),
);
