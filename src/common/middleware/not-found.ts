import type { RequestHandler } from 'express';
import { ApiError } from '../http/api-error';

/**
 * Última parada del enrutado: nada respondió, así que la ruta no
 * existe. Lanza ApiError para que el errorHandler formatee la respuesta
 * con la misma envoltura que el resto de endpoints.
 */
export function notFoundHandler(): RequestHandler {
	return (req) => {
		throw ApiError.notFound(`Route not found: ${req.method} ${req.path}`);
	};
}
