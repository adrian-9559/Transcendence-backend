import { ZodError, z } from 'zod';
import { ApiError } from '../http/api-error';
import { logger } from '../logger';
import { fakeResponse } from '../../testing/express.fixtures';
import { errorHandler } from './error-handler';

function call(err: unknown) {
	const res = fakeResponse();
	errorHandler(err, {} as never, res as never, jest.fn() as never);
	return res;
}

describe('errorHandler', () => {
	beforeEach(() =>
		jest.spyOn(logger, 'error').mockImplementation(() => undefined),
	);
	afterEach(() => jest.restoreAllMocks());

	it('renderiza un ApiError con su propio status', () => {
		const res = call(ApiError.unauthorized());

		expect(res.status).toHaveBeenCalledWith(401);
		expect(res.json).toHaveBeenCalledWith({
			success: false,
			data: null,
			error: { code: 'UNAUTHORIZED', message: 'Invalid credentials' },
		});
	});

	it('loguea los ApiError con status 5xx', () => {
		call(ApiError.serviceUnavailable('Supabase is down'));
		expect(logger.error).toHaveBeenCalled();
	});

	it('no loguea los ApiError 4xx', () => {
		call(ApiError.badRequest('mal'));
		expect(logger.error).not.toHaveBeenCalled();
	});

	it('convierte un ZodError sin validar en un 400', () => {
		const zodError = new ZodError([
			{ code: 'custom', path: ['email'], message: 'invalid email', input: '' },
		]);
		const res = call(zodError);

		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith(
			expect.objectContaining({
				error: expect.objectContaining({
					details: [{ field: 'email', message: 'invalid email' }],
				}),
			}),
		);
	});

	it('informa el JSON malformado como 400', () => {
		const syntax = new SyntaxError('Unexpected token }');
		(syntax as unknown as { body: string }).body = '{';
		const res = call(syntax);

		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith(
			expect.objectContaining({
				error: expect.objectContaining({ code: 'BAD_REQUEST' }),
			}),
		);
	});

	it('esconde los errores inesperados tras un 500 genérico', () => {
		const res = call(new Error('stack trace con secretos'));

		expect(res.status).toHaveBeenCalledWith(500);
		expect(res.json).toHaveBeenCalledWith({
			success: false,
			data: null,
			error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
		});
		expect(logger.error).toHaveBeenCalled();
	});

	it('acepta throwables que no son Error', () => {
		expect(call('solo una cadena').status).toHaveBeenCalledWith(500);
	});

	it('delega al handler por defecto si ya se enviaron cabeceras', () => {
		const res = fakeResponse();
		res.headersSent = true;
		const next = jest.fn();
		const err = new Error('tarde');

		errorHandler(err, {} as never, res as never, next as never);

		expect(next).toHaveBeenCalledWith(err);
		expect(res.json).not.toHaveBeenCalled();
	});

	it('sigue funcionando cuando los issues de zod no tienen path', () => {
		const result = z.string().safeParse(1);
		expect(call(result.error).status).toHaveBeenCalledWith(400);
	});
});
