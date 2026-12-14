import {
	Router,
	type NextFunction,
	type Request,
	type Response,
} from 'express';
import multer from 'multer';
import { asyncHandler } from '../common/http/async-handler';
import { ApiError } from '../common/http/api-error';
import { sendOk } from '../common/http/respond';
import { parseBearerToken } from '../common/middleware/require-auth';
import {
	AVATAR_MAX_BYTES,
	AVATAR_MIME_TYPES,
	removeAvatar,
	uploadAvatar,
	type AvatarResponse,
} from './avatars.service';

export const avatarsRouter = Router();

/**
 * Subida en memoria: el backend valida y reenvía a Storage, nunca se
 * escribe al disco (el plan gratuito de Render tiene filesystem
 * efímero). Campo `file`; MIME fuera de la lista se descarta aquí y la
 * ruta responde 400.
 */
const upload = multer({
	storage: multer.memoryStorage(),
	limits: { fileSize: AVATAR_MAX_BYTES, files: 1 },
	fileFilter: (_req, file, cb) => {
		if (file.mimetype in AVATAR_MIME_TYPES) cb(null, true);
		else cb(null, false);
	},
});

/**
 * EN: Runs the multer upload and maps its errors to the API format.
 * ES: Ejecuta la subida de multer y traduce sus errores al formato de la API.
 * @param req EN: Express request. / ES: Petición de Express.
 * @param res EN: Express response. / ES: Respuesta de Express.
 * @param next EN: Next middleware callback. / ES: Callback al siguiente middleware.
 * @returns EN: Nothing. / ES: Nada.
 */
function uploadSingle(req: Request, res: Response, next: NextFunction): void {
	upload.single('file')(req, res, (err: unknown) => {
		if (err instanceof multer.MulterError) {
			if (err.code === 'LIMIT_FILE_SIZE') {
				next(ApiError.payloadTooLarge('Avatar file is too large (max 2 MB)'));
				return;
			}
			next(ApiError.badRequest('Invalid avatar upload'));
			return;
		}
		next(err);
	});
}

/**
 * `POST /api/auth/avatar` — sube (o reemplaza) la foto del portador del
 * token. `multipart/form-data` con campo `file` (JPEG, PNG o WebP, max
 * 2 MB). Responde 200 con `{ avatarUrl }`.
 */
avatarsRouter.post(
	'/',
	uploadSingle,
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const file = (req as Request & { file?: Express.Multer.File }).file;
		if (!file) {
			throw ApiError.badRequest('Avatar file is required (JPEG, PNG or WebP)');
		}
		sendOk<AvatarResponse>(
			res,
			await uploadAvatar(token, {
				buffer: file.buffer,
				mimetype: file.mimetype,
			}),
		);
	}),
);

/**
 * `DELETE /api/auth/avatar` — quita la foto del portador del token.
 * Idempotente: sin foto se responde éxito igual.
 */
avatarsRouter.delete(
	'/',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		sendOk<AvatarResponse>(res, await removeAvatar(token));
	}),
);
