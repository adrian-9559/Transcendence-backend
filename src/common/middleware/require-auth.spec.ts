import type { Request, Response } from 'express';
import type { User } from '../../models';
import { ApiError } from '../http/api-error';
import { currentUser, parseBearerToken, requireAuth } from './require-auth';

jest.mock('../../auth/auth.service', () => ({
	getCurrentUser: jest.fn(),
}));

import { getCurrentUser } from '../../auth/auth.service';

const user: User = {
	id: '11111111-1111-4111-8111-111111111111',
	email: 'ada@example.com',
	name: 'Ada Lovelace',
	theme: 'cyan',
	avatar: { shape: 'Cube', eyes: 'Slant', color: 'mono' },
	level: 1,
	avatarUrl: null,
	createdAt: '2024-01-01T00:00:00.000Z',
	lastSignInAt: null,
};

/**
 * EN: Builds a fake request with the given headers.
 * ES: Crea una petición falsa con las cabeceras indicadas.
 * @param headers EN: Header map / ES: mapa de cabeceras.
 * @returns EN: Fake Express request / ES: petición Express falsa.
 */
function fakeReq(headers: Record<string, string>) {
	return { header: (name: string) => headers[name] } as unknown as Request;
}

/**
 * EN: Builds a fake response with empty locals.
 * ES: Crea una respuesta falsa con locals vacío.
 * @returns EN: Fake Express response / ES: respuesta Express falsa.
 */
function fakeRes() {
	return { locals: {} } as Response;
}

/**
 * EN: Runs requireAuth with fake request and response.
 * ES: Ejecuta requireAuth con petición y respuesta falsas.
 * @param headers EN: Header map / ES: mapa de cabeceras.
 * @param res EN: Fake response / ES: respuesta falsa.
 * @returns EN: Next spy and response used / ES: espía de next y respuesta usada.
 */
function run(headers: Record<string, string>, res = fakeRes()) {
	const spy = jest.fn<(err?: unknown) => void>();
	requireAuth()(fakeReq(headers), res, spy);
	return { spy, res };
}

/**
 * EN: Waits one event-loop tick so pending promises settle.
 * ES: Espera un tick del event loop para que se resuelvan las promesas pendientes.
 * @returns EN: Promise resolved on next tick / ES: promesa resuelta en el siguiente tick.
 */
const tick = () => new Promise(process.nextTick);

describe('requireAuth', () => {
	beforeEach(() => {
		jest.mocked(getCurrentUser).mockReset();
	});

	it('deja el usuario en res.locals y llama a next', async () => {
		jest.mocked(getCurrentUser).mockResolvedValue(user);
		const { spy, res } = run({ authorization: 'Bearer abc' });
		await tick();

		expect(getCurrentUser).toHaveBeenCalledWith('abc');
		expect(res.locals.user).toEqual(user);
		expect(spy).toHaveBeenCalledWith();
	});

	it('acepta el esquema en minúsculas', async () => {
		jest.mocked(getCurrentUser).mockResolvedValue(user);
		const { res } = run({ authorization: 'bearer abc' });
		await tick();

		expect(res.locals.user).toEqual(user);
	});

	it('rechaza una cabecera ausente', async () => {
		const { spy } = run({});
		await tick();

		expect(spy.mock.calls[0]?.[0]).toBeInstanceOf(ApiError);
		expect((spy.mock.calls[0]?.[0] as ApiError).status).toBe(401);
	});

	it('rechaza un esquema distinto de Bearer', async () => {
		const { spy } = run({ authorization: 'Basic abc' });
		await tick();

		expect((spy.mock.calls[0]?.[0] as ApiError).message).toBe(
			'Expected format is "Bearer <token>"',
		);
	});

	it('rechaza "Bearer" sin token', async () => {
		const { spy } = run({ authorization: 'Bearer' });
		await tick();

		expect((spy.mock.calls[0]?.[0] as ApiError).status).toBe(401);
	});

	it('propaga el 401 de un token caducado', async () => {
		jest
			.mocked(getCurrentUser)
			.mockRejectedValue(ApiError.unauthorized('Invalid token'));
		const { spy } = run({ authorization: 'Bearer caducado' });
		await tick();

		expect((spy.mock.calls[0]?.[0] as ApiError).message).toBe('Invalid token');
	});
});

describe('currentUser', () => {
	it('devuelve el usuario que dejó requireAuth', () => {
		expect(currentUser({ locals: { user } })).toBe(user);
	});

	it('lanza 401 si no hay usuario', () => {
		expect(() => currentUser({ locals: {} })).toThrow(ApiError);
		try {
			currentUser({ locals: {} });
		} catch (err) {
			expect((err as ApiError).message).toBe('User not authenticated');
		}
	});
});

describe('parseBearerToken', () => {
	it('extrae el token de una cabecera Bearer', () => {
		expect(parseBearerToken(fakeReq({ authorization: 'Bearer abc123' }))).toBe(
			'abc123',
		);
	});

	it('acepta el esquema en minúsculas y espacios extra', () => {
		expect(
			parseBearerToken(fakeReq({ authorization: '  bearer   abc123  ' })),
		).toBe('abc123');
	});

	it('lanza 401 sin cabecera', () => {
		expect(() => parseBearerToken(fakeReq({}))).toThrow(ApiError);
		try {
			parseBearerToken(fakeReq({}));
		} catch (err) {
			expect((err as ApiError).message).toBe('Missing Authorization header');
		}
	});

	it('lanza 401 con otro esquema o sin token', () => {
		for (const authorization of ['Basic abc', 'Bearer', 'Bearer ']) {
			let status: number | undefined;
			try {
				parseBearerToken(fakeReq({ authorization }));
			} catch (err) {
				status = (err as ApiError).status;
			}
			expect(status).toBe(401);
		}
	});
});
