import type { ZodType } from 'zod';
import { ApiError } from './api-error';

/**
 * EN: Validates a value against a Zod schema or throws a 400 ApiError.
 * ES: Valida un valor contra un esquema Zod o lanza un ApiError 400.
 * @param schema EN: Zod schema to validate with / ES: esquema Zod con el que validar.
 * @param value EN: Unknown value to validate / ES: valor desconocido a validar.
 * @returns EN: Validated and normalized value / ES: valor validado y normalizado.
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
