import type { RequestHandler } from 'express';
import { getCurrentUser } from '../../auth/auth.service';
import type { User } from '../../models';
import { asyncHandler } from '../http/async-handler';
import { ApiError } from '../http/api-error';

declare global {
	// eslint-disable-next-line @typescript-eslint/no-namespace
	namespace Express {
		interface Locals {
			user?: User;
		}
	}
}

/**
 * Exige `Authorization: Bearer <access_token>` y deja el usuario
 * resuelto en `res.locals.user`. La validación va contra el servidor de
 * Auth, así que un token falsificado, caducado o revocado se rechaza.
 */
export function requireAuth(): RequestHandler {
	return asyncHandler(async (req, res, next) => {
		const header = req.header('authorization');
		if (!header) {
			throw ApiError.unauthorized('Missing Authorization header');
		}

		const [scheme, ...rest] = header.trim().split(/\s+/);
		const token = rest.join(' ');
		if (scheme?.toLowerCase() !== 'bearer' || !token) {
			throw ApiError.unauthorized('Expected format is "Bearer <token>"');
		}

		res.locals.user = await getCurrentUser(token);
		next();
	});
}

/** Lector tipado del usuario que dejó `requireAuth`. */
export function currentUser(res: { locals: { user?: User } }): User {
	if (!res.locals.user) throw ApiError.unauthorized('User not authenticated');
	return res.locals.user;
}
