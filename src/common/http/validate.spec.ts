import { z } from 'zod';
import { ApiError } from './api-error';
import { parseOrThrow } from './validate';

const schema = z.object({
	email: z.email(),
	age: z.coerce.number().int().min(0),
});

describe('parseOrThrow', () => {
	it('returns the parsed value on success', () => {
		expect(
			parseOrThrow(schema, { email: 'ada@example.com', age: '36' }),
		).toEqual({
			email: 'ada@example.com',
			age: 36,
		});
	});

	it('throws 400 with per-field details on failure', () => {
		expect.assertions(3);
		try {
			parseOrThrow(schema, { email: 'nope', age: -1 });
		} catch (err) {
			expect(err).toBeInstanceOf(ApiError);
			const apiErr = err as ApiError;
			expect(apiErr.status).toBe(400);
			expect(apiErr.toPayload().error.details).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ field: 'email' }),
					expect.objectContaining({ field: 'age' }),
				]),
			);
		}
	});

	it('reports "(raíz)" for issues without a path', () => {
		const rootSchema = z.string();
		try {
			parseOrThrow(rootSchema, 42);
			throw new Error('debería haber lanzado');
		} catch (err) {
			const details = (err as ApiError).toPayload().error.details as {
				field: string;
			}[];
			expect(details[0].field).toBe('(root)');
		}
	});
});
