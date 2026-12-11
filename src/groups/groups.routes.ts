import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { parseBearerToken } from '../common/middleware/require-auth';
import {
	addMemberSchema,
	chatHistoryQuerySchema,
	createGroupSchema,
	groupIdParamSchema,
	type ChatGroup,
	type ChatHistoryResponse,
	type DeleteGroupResponse,
	type GroupListResponse,
	type RemoveMemberResponse,
} from '../models';
import {
	addGroupMember,
	createGroup,
	deleteGroup,
	getGroupHistory,
	listGroups,
	removeGroupMember,
} from './groups.service';

export const groupsRouter = Router();

/**
 * `POST /api/groups` — crea un grupo con nombre e invitados. El creador
 * queda incluido siempre; no hace falta ser amigos entre sí. Responde
 * 201 con el grupo y sus miembros enriquecidos.
 */
groupsRouter.post(
	'/',
	asyncHandler(
		/**
		 * EN: Creates a group with name and invited members.
		 * ES: Crea un grupo con nombre y miembros invitados.
		 * @param req EN: Express request with group input. / ES: Petición Express con datos del grupo.
		 * @param res EN: Express response. / ES: Respuesta Express.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const input = parseOrThrow(createGroupSchema, req.body);
			sendOk<ChatGroup>(res, await createGroup(token, input), 201);
		},
	),
);

/**
 * `GET /api/groups` — grupos donde participa el portador, cada uno con
 * sus miembros. Sin query params, por convención del repo.
 */
groupsRouter.get(
	'/',
	asyncHandler(
		/**
		 * EN: Lists groups where the bearer takes part.
		 * ES: Lista grupos donde participa el portador.
		 * @param req EN: Express request with bearer token. / ES: Petición Express con token portador.
		 * @param res EN: Express response. / ES: Respuesta Express.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			sendOk<GroupListResponse>(res, await listGroups(token));
		},
	),
);

/**
 * `POST /api/groups/:groupId/members` — añade un miembro. Solo un
 * miembro puede invitar (si no, 404). Idempotente.
 */
groupsRouter.post(
	'/:groupId/members',
	asyncHandler(
		/**
		 * EN: Adds a member to the group idempotently.
		 * ES: Añade un miembro al grupo de forma idempotente.
		 * @param req EN: Express request with group and user ids. / ES: Petición Express con ids de grupo y usuario.
		 * @param res EN: Express response. / ES: Respuesta Express.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const { groupId } = parseOrThrow(groupIdParamSchema, req.params);
			const { userId } = parseOrThrow(addMemberSchema, req.body);
			sendOk<ChatGroup>(res, await addGroupMember(token, groupId, userId));
		},
	),
);

/**
 * `GET /api/groups/:groupId/messages` — historial del grupo en
 * ascendente, paginado por cursor (`?before=<iso>&limit=<1-100>`,
 * defecto 50 últimos). Solo miembros; si no, 404.
 */
groupsRouter.get(
	'/:groupId/messages',
	asyncHandler(
		/**
		 * EN: Returns the group message history paginated by cursor.
		 * ES: Devuelve el historial de mensajes del grupo paginado por cursor.
		 * @param req EN: Express request with group id and query. / ES: Petición Express con id de grupo y consulta.
		 * @param res EN: Express response. / ES: Respuesta Express.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const { groupId } = parseOrThrow(groupIdParamSchema, {
				groupId: req.params.groupId,
			});
			const query = parseOrThrow(chatHistoryQuerySchema, req.query);
			sendOk<ChatHistoryResponse>(
				res,
				await getGroupHistory(token, groupId, query),
			);
		},
	),
);

/**
 * `DELETE /api/groups/:groupId/members/:userId` — saca a un miembro
 * (o sale uno mismo). Solo un miembro puede hacerlo. Idempotente.
 * Al administrador solo se le saca él mismo, y si se va el grupo se
 * disuelve.
 */
groupsRouter.delete(
	'/:groupId/members/:userId',
	asyncHandler(
		/**
		 * EN: Removes a member or leaves the group idempotently.
		 * ES: Saca a un miembro o sale del grupo de forma idempotente.
		 * @param req EN: Express request with group and user ids. / ES: Petición Express con ids de grupo y usuario.
		 * @param res EN: Express response. / ES: Respuesta Express.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const { groupId } = parseOrThrow(groupIdParamSchema, {
				groupId: req.params.groupId,
			});
			const { userId } = parseOrThrow(addMemberSchema, {
				userId: req.params.userId,
			});
			sendOk<RemoveMemberResponse>(
				res,
				await removeGroupMember(token, groupId, userId),
			);
		},
	),
);

/**
 * `DELETE /api/groups/:groupId` — elimina el grupo y sus mensajes.
 * Solo el administrador (quien lo creó) puede: 403 para el resto de
 * miembros y 404 si no eres miembro (no se revela si el grupo existe).
 */
groupsRouter.delete(
	'/:groupId',
	asyncHandler(
		/**
		 * EN: Deletes the whole group with its messages.
		 * ES: Elimina el grupo entero con sus mensajes.
		 * @param req EN: Express request with group id. / ES: Petición Express con id de grupo.
		 * @param res EN: Express response. / ES: Respuesta Express.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const { groupId } = parseOrThrow(groupIdParamSchema, {
				groupId: req.params.groupId,
			});
			sendOk<DeleteGroupResponse>(res, await deleteGroup(token, groupId));
		},
	),
);
