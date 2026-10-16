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
	type GroupListResponse,
	type RemoveMemberResponse,
} from '../models';
import {
	addGroupMember,
	createGroup,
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
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const input = parseOrThrow(createGroupSchema, req.body);
		sendOk<ChatGroup>(res, await createGroup(token, input), 201);
	}),
);

/**
 * `GET /api/groups` — grupos donde participa el portador, cada uno con
 * sus miembros. Sin query params, por convención del repo.
 */
groupsRouter.get(
	'/',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		sendOk<GroupListResponse>(res, await listGroups(token));
	}),
);

/**
 * `POST /api/groups/:groupId/members` — añade un miembro. Solo un
 * miembro puede invitar (si no, 404). Idempotente.
 */
groupsRouter.post(
	'/:groupId/members',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { groupId } = parseOrThrow(groupIdParamSchema, req.params);
		const { userId } = parseOrThrow(addMemberSchema, req.body);
		sendOk<ChatGroup>(res, await addGroupMember(token, groupId, userId));
	}),
);

/**
 * `GET /api/groups/:groupId/messages` — historial del grupo en
 * ascendente, paginado por cursor (`?before=<iso>&limit=<1-100>`,
 * defecto 50 últimos). Solo miembros; si no, 404.
 */
groupsRouter.get(
	'/:groupId/messages',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { groupId } = parseOrThrow(groupIdParamSchema, {
			groupId: req.params.groupId,
		});
		const query = parseOrThrow(chatHistoryQuerySchema, req.query);
		sendOk<ChatHistoryResponse>(
			res,
			await getGroupHistory(token, groupId, query),
		);
	}),
);

/**
 * `DELETE /api/groups/:groupId/members/:userId` — saca a un miembro
 * (o sale uno mismo). Solo un miembro puede hacerlo. Idempotente, y
 * si el grupo se queda vacío se borra solo.
 */
groupsRouter.delete(
	'/:groupId/members/:userId',
	asyncHandler(async (req, res) => {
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
	}),
);
