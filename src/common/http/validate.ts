import type { ZodType } from 'zod';
import { ApiError } from './api-error';

/**
 * Valida y normaliza una parte de la petición (body, query, params).
 * El resultado va al campo original para que los handlers trabajen con
 * datos ya saneados, y falla con 400 + detalle por campo.
 */
export function parseOrThrow<T>(schema: ZodType<T>, value: unknown): T {
	const result = schema.safeParse(value);
	if (result.success) return result.data;

	const details = result.error.issues.map((issue) => ({
		field: issue.path.join('.') || '(root)',
		message: issue.message,
	}));
	throw ApiError.badRequest('Invalid request data', details);
}
