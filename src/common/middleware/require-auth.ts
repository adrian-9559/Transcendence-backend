import type { Request, RequestHandler } from 'express';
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
 * EN: Builds middleware requiring a Bearer token and storing the user in res.locals.
 * ES: Crea un middleware que exige token Bearer y guarda el usuario en res.locals.
 * @returns EN: Express middleware enforcing authentication / ES: middleware Express que exige autenticación.
 */
export function requireAuth(): RequestHandler {
	return asyncHandler(async (req, res, next) => {
		res.locals.user = await getCurrentUser(parseBearerToken(req));
		next();
	});
}

/**
 * EN: Extracts the Bearer token from the Authorization header.
 * ES: Extrae el token Bearer de la cabecera Authorization.
 * @param req EN: Express request / ES: petición de Express.
 * @returns EN: Raw token string / ES: cadena del token sin procesar.
 */
export function parseBearerToken(req: Request): string {
	const header = req.header('authorization');
	if (!header) {
		throw ApiError.unauthorized('Missing Authorization header');
	}

	const [scheme, ...rest] = header.trim().split(/\s+/);
	const token = rest.join(' ');
	if (scheme?.toLowerCase() !== 'bearer' || !token) {
		throw ApiError.unauthorized('Expected format is "Bearer <token>"');
	}
	return token;
}

/**
 * EN: Returns the authenticated user stored by requireAuth.
 * ES: Devuelve el usuario autenticado guardado por requireAuth.
 * @param res EN: Object holding locals with the user / ES: objeto con locals que contiene el usuario.
 * @returns EN: Authenticated user / ES: usuario autenticado.
 */
export function currentUser(res: { locals: { user?: User } }): User {
	if (!res.locals.user) throw ApiError.unauthorized('User not authenticated');
	return res.locals.user;
}
