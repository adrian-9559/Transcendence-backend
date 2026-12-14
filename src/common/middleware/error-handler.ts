import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../http/api-error';
import { logger } from '../logger';

/**
 * EN: Converts any thrown error into the API envelope with the right status.
 * ES: Convierte cualquier error lanzado al sobre de la API con el estado correcto.
 * @param err EN: Thrown error / ES: error lanzado.
 * @param _req EN: Express request / ES: petición de Express.
 * @param res EN: Express response / ES: respuesta de Express.
 * @param next EN: Next middleware / ES: siguiente middleware.
 * @returns EN: Nothing; sends the error envelope via res, or delegates to next when headers were already sent / ES: Nada; envía el sobre de error vía res, o delega a next si las cabeceras ya se enviaron.
 */
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
	if (res.headersSent) {
		next(err);
		return;
	}

	if (err instanceof ApiError) {
		if (err.status >= 500) logger.error(`${err.code}: ${err.message}`);
		res.status(err.status).json(err.toPayload());
		return;
	}

	if (err instanceof ZodError) {
		res
			.status(400)
			.json(
				ApiError.badRequest(
					'Invalid request data',
					zodDetails(err),
				).toPayload(),
			);
		return;
	}

	const parserError = bodyParserError(err);
	if (parserError === 'entity.too.large') {
		res
			.status(413)
			.json(
				ApiError.payloadTooLarge(
					'Request body is too large (limit 100kb)',
				).toPayload(),
			);
		return;
	}
	if (parserError === 'entity.parse.failed') {
		res.status(400).json(ApiError.badRequest('Malformed JSON').toPayload());
		return;
	}

	logger.error(`Unhandled: ${err instanceof Error ? err.stack : String(err)}`);
	res.status(500).json(ApiError.internal().toPayload());
};

/**
 * EN: Returns the body-parser error type, or null when it is not one.
 * ES: Devuelve el tipo de error de body-parser, o null si no lo es.
 * @param err EN: Unknown thrown value / ES: valor lanzado desconocido.
 * @returns EN: Error type starting with entity. or null / ES: tipo de error que empieza por entity. o null.
 */
function bodyParserError(err: unknown): string | null {
	if (typeof err !== 'object' || err === null) return null;
	const { type } = err as { type?: unknown };
	return typeof type === 'string' && type.startsWith('entity.') ? type : null;
}

/**
 * EN: Maps Zod issues to per-field error details.
 * ES: Convierte los issues de Zod en detalles de error por campo.
 * @param err EN: Zod validation error / ES: error de validación de Zod.
 * @returns EN: Field and message pairs / ES: pares de campo y mensaje.
 */
function zodDetails(err: ZodError): { field: string; message: string }[] {
	return err.issues.map((issue) => ({
		field: issue.path.join('.') || '(root)',
		message: issue.message,
	}));
}
