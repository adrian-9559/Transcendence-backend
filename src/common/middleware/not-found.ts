import type { RequestHandler } from 'express';
import { ApiError } from '../http/api-error';

/**
 * EN: Builds the final 404 handler for unknown routes.
 * ES: Crea el manejador 404 final para rutas desconocidas.
 * @returns EN: Handler throwing a NOT_FOUND ApiError / ES: manejador que lanza un ApiError NOT_FOUND.
 */
export function notFoundHandler(): RequestHandler {
	return (req) => {
		throw ApiError.notFound(`Route not found: ${req.method} ${req.path}`);
	};
}
