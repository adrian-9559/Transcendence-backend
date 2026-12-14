import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { parseBearerToken } from '../common/middleware/require-auth';
import { recordMatchSchema, type RecordMatchResponse } from '../models';
import { recordMatch } from './matches.service';

export const matchesRouter = Router();

/**
 * `POST /api/matches` — registra la partida del portador del token y
 * responde `201` con lo desbloqueado en esta llamada (`unlocked: []`
 * si la partida no desbloquea nada: la partida sí se registró).
 * `mode` desconocido o cuerpo ilegible → `400`.
 */
matchesRouter.post(
	'/',
	asyncHandler(
		/**
		 * EN: Records the bearer match and responds 201.
		 * ES: Registra la partida del portador y responde 201.
		 * @param req EN: Express request with the match body. / ES: Petición Express con el cuerpo de la partida.
		 * @param res EN: Express response sent with status 201. / ES: Respuesta Express enviada con estado 201.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const input = parseOrThrow(recordMatchSchema, req.body);
			sendOk<RecordMatchResponse>(res, await recordMatch(token, input), 201);
		},
	),
);
