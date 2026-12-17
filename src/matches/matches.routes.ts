import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { parseBearerToken } from '../common/middleware/require-auth';
import {
	matchHistoryQuerySchema,
	matchIdParamsSchema,
	recordMatchSchema,
	setMatchOutcomeSchema,
	type MatchHistoryResponse,
	type RecordMatchResponse,
	type SetMatchOutcomeResponse,
} from '../models';
import {
	listMyMatches,
	recordMatch,
	setMyMatchOutcome,
} from './matches.service';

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

/**
 * `GET /api/matches?limit&offset` — el historial del portador del token,
 * de la más nueva a la más vieja, con `total` y `best` (mejor
 * puntuación en una sola partida).
 */
matchesRouter.get(
	'/',
	asyncHandler(
		/**
		 * EN: Responds with one page of the bearer match history.
		 * ES: Responde con una página del historial del portador.
		 * @param req EN: Express request with limit/offset in the query. / ES: Petición Express con limit/offset en la query.
		 * @param res EN: Express response. / ES: Respuesta Express.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const query = parseOrThrow(matchHistoryQuerySchema, req.query);
			sendOk<MatchHistoryResponse>(res, await listMyMatches(token, query));
		},
	),
);

/**
 * `PATCH /api/matches/:id/outcome` con `{ outcome }` — apunta cómo acabó
 * una partida del portador (`landed`, `hard` o `crash`). `404` si no
 * existe o no es suya; `409` si ya tenía otro resultado.
 */
matchesRouter.patch(
	'/:id/outcome',
	asyncHandler(
		/**
		 * EN: Sets the outcome of a bearer own match.
		 * ES: Apunta el resultado de una partida del portador.
		 * @param req EN: Express request with the id and the outcome. / ES: Petición Express con el id y el resultado.
		 * @param res EN: Express response. / ES: Respuesta Express.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const { id } = parseOrThrow(matchIdParamsSchema, req.params);
			const input = parseOrThrow(setMatchOutcomeSchema, req.body);
			sendOk<SetMatchOutcomeResponse>(
				res,
				await setMyMatchOutcome(token, id, input),
			);
		},
	),
);
