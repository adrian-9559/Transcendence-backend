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

	// JSON malformado: body-parser lanza SyntaxError con la propiedad body.
	if (err instanceof SyntaxError && 'body' in err) {
		res.status(400).json(ApiError.badRequest('Malformed JSON').toPayload());
		return;
	}

	logger.error(`Unhandled: ${err instanceof Error ? err.stack : String(err)}`);
	res.status(500).json(ApiError.internal().toPayload());
};

function zodDetails(err: ZodError): { field: string; message: string }[] {
	return err.issues.map((issue) => ({
		field: issue.path.join('.') || '(root)',
		message: issue.message,
	}));
}
