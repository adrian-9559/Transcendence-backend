import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../http/api-error';
import { notFoundHandler } from './not-found';

describe('notFoundHandler', () => {
	it('throws a 404 ApiError with the method and path', () => {
		const req = { method: 'POST', path: '/api/nada' } as Request;
		const res = {} as Response;
		const next = jest.fn() as unknown as NextFunction;

		expect(() => notFoundHandler()(req, res, next)).toThrow(ApiError);
		try {
			notFoundHandler()(req, res, next);
		} catch (err) {
			const apiErr = err as ApiError;
			expect(apiErr.status).toBe(404);
			expect(apiErr.message).toBe('Route not found: POST /api/nada');
		}
	});
});
