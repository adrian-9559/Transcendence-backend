import { ApiError } from './api-error';

describe('ApiError', () => {
	it('guarda status, code y message', () => {
		const err = new ApiError(418, 'TEAPOT', 'soy un tetera');
		expect(err).toBeInstanceOf(Error);
		expect(err.status).toBe(418);
		expect(err.code).toBe('TEAPOT');
		expect(err.message).toBe('soy un tetera');
		expect(err.name).toBe('ApiError');
	});

	it('serializes to the api envelope without details when undefined', () => {
		expect(ApiError.internal().toPayload()).toEqual({
			success: false,
			data: null,
			error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
		});
	});

	it('includes details when provided', () => {
		const payload = ApiError.badRequest('Datos inválidos', [
			{ field: 'email' },
		]).toPayload();
		expect(payload.error.details).toEqual([{ field: 'email' }]);
	});

	it.each([
		[ApiError.badRequest('x'), 400, 'BAD_REQUEST'],
		[ApiError.unauthorized('x'), 401, 'UNAUTHORIZED'],
		[ApiError.forbidden('x'), 403, 'FORBIDDEN'],
		[ApiError.notFound('x'), 404, 'NOT_FOUND'],
		[ApiError.conflict('x'), 409, 'CONFLICT'],
		[ApiError.payloadTooLarge('x'), 413, 'PAYLOAD_TOO_LARGE'],
		[ApiError.tooManyRequests('x'), 429, 'TOO_MANY_REQUESTS'],
		[ApiError.internal(), 500, 'INTERNAL_ERROR'],
		[ApiError.serviceUnavailable('x'), 503, 'SERVICE_UNAVAILABLE'],
	] as const)('factory %p -> %i %s', (err, status, code) => {
		expect(err.status).toBe(status);
		expect(err.code).toBe(code);
	});
});
