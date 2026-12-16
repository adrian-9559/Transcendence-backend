import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { parseOptionalBearerToken } from '../common/middleware/require-auth';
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
 * por campo.
 *
 * Sin token (invitado) → el ranking público con `me: null`; con
 * `scope=friends` → `401`, porque sin sesión no hay amigos. Cabecera
 * `Authorization` mal formada o token inválido → `401`.
 */
leaderboardRouter.get(
	'/',
	asyncHandler(
		/**
		 * EN: Returns the requested leaderboard page with totals and own position.
		 * ES: Devuelve la página pedida del ranking con totales y posición propia.
		 * @param req EN: Express request with the leaderboard query. / ES: Petición Express con la query del ranking.
		 * @param res EN: Express response sent with status 200. / ES: Respuesta Express enviada con estado 200.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseOptionalBearerToken(req);
			const query = parseOrThrow(leaderboardQuerySchema, req.query);
			sendOk<LeaderboardResponse>(res, await getLeaderboard(token, query));
		},
	),
);
