import { fetchAuthUser } from '../auth/auth.service';
import { createApp } from '../app';
import { ApiError } from '../common/http/api-error';
import { api, apiError, data } from '../testing/api.client';
import type { RaceTokenResponse } from './race.types';

jest.mock(
	'../auth/auth.service',
	/**
	 * EN: Stubs the auth user fetcher.
	 * ES: Sustituye la obtención del usuario autenticado.
	 * @returns EN: Mocked auth service. / ES: Servicio de auth simulado.
	 */
	() => ({
		fetchAuthUser: jest.fn(),
	}),
);

const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

/**
 * EN: Groups the race HTTP routes tests.
 * ES: Agrupa las pruebas de las rutas HTTP de carreras.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('race.routes', () => {
	/**
	 * EN: Resets the auth mocks before each test.
	 * ES: Reinicia los mocks de auth antes de cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.clearAllMocks();
	});

	/**
	 * EN: Returns 401 without an Authorization header.
	 * ES: Devuelve401 sin cabecera Authorization.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/race/token');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
		expect(fetchAuthUser).not.toHaveBeenCalled();
	});

	/**
	 * EN: Propagates the 401 of an invalid token.
	 * ES: Propaga el401 de un token inválido.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 con un token inválido', async () => {
		jest
			.mocked(fetchAuthUser)
			.mockRejectedValue(ApiError.unauthorized('Invalid or expired token'));

		const res = await client.get('/api/race/token').set(AUTH);

		expect(res.status).toBe(401);
		expect(apiError(res).code).toBe('UNAUTHORIZED');
	});

	/**
	 * EN: Returns the validated token for the WebSocket first frame.
	 * ES: Devuelve el token validado para el primer frame del WebSocket.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con el token ya validado', async () => {
		jest.mocked(fetchAuthUser).mockResolvedValue({ id: 'user-1' } as never);

		const res = await client.get('/api/race/token').set(AUTH);

		expect(res.status).toBe(200);
		expect(data<RaceTokenResponse>(res)).toEqual({
			token: 'access-token-abc',
		});
		expect(fetchAuthUser).toHaveBeenCalledWith('access-token-abc');
	});
});
