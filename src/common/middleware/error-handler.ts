import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../http/api-error';
import { logger } from '../logger';

/**
 * Manejador de errores central. Convierte cualquier excepción en el
 * sobre `{ success, data, error }` con el status correcto: los ApiError
 * respetan su código, un ZodError sin validar se trata como 400 y todo
 * lo demás se degrada a 500 sin filtrar detalles al cliente.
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

	// Errores de body-parser, identificables por su campo `type`:
	// son culpa del cliente, nunca un 500.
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

/** Devuelve el `type` de un error de body-parser, o `null` si no lo es. */
function bodyParserError(err: unknown): string | null {
	if (typeof err !== 'object' || err === null) return null;
	const { type } = err as { type?: unknown };
	return typeof type === 'string' && type.startsWith('entity.') ? type : null;
}

function zodDetails(err: ZodError): { field: string; message: string }[] {
	return err.issues.map((issue) => ({
		field: issue.path.join('.') || '(root)',
		message: issue.message,
	}));
}
