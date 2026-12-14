import type { NextFunction, Request, Response } from 'express';
import { asyncHandler } from './async-handler';

type FakeRequest = Request;
type FakeResponse = Response;

/**
 * EN: Builds empty request, response and mocked next for tests.
 * ES: Crea request, response vacíos y un next simulado para los tests.
 * @returns EN: Fake req, res, next and the jest spy / ES: req, res y next simulados junto al espía de jest.
 */
function fake() {
	const res = {} as FakeResponse;
	const next = jest.fn();
	return {
		req: {} as FakeRequest,
		res,
		next: next as unknown as NextFunction,
		spy: next,
	};
}

/**
 * EN: Waits one event-loop tick so pending promises settle.
 * ES: Espera un tick del event loop para que se resuelvan las promesas pendientes.
 * @returns EN: Promise resolved on next tick / ES: promesa resuelta en el siguiente tick.
 */
const tick = () => new Promise(process.nextTick);

describe('asyncHandler', () => {
	it('no toca next si el handler resuelve (el handler decide)', async () => {
		const { req, res, next } = fake();
		asyncHandler(() => undefined)(req, res, next);
		await tick();

		expect(next).not.toHaveBeenCalled();
	});

	it('reenvía req, res y next al handler', async () => {
		const { req, res, next, spy } = fake();
		const handler = jest.fn(() => next());
		asyncHandler(handler)(req, res, next);
		await tick();

		expect(handler).toHaveBeenCalledWith(req, res, next);
		expect(spy).toHaveBeenCalledTimes(1);
	});

	it('enruta a next una promesa rechazada', async () => {
		const { req, res, next, spy } = fake();
		const boom = new Error('boom');
		asyncHandler(() => Promise.reject(boom))(req, res, next);
		await tick();

		expect(spy).toHaveBeenCalledWith(boom);
	});

	it('enruta a next un throw síncrono', async () => {
		const { req, res, next, spy } = fake();
		const boom = new Error('sync boom');
		asyncHandler(() => {
			throw boom;
		})(req, res, next);
		await tick();

		expect(spy).toHaveBeenCalledWith(boom);
	});
});
