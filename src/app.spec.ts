import { createApp } from './app';
import { api, apiError, data } from './testing/api.client';

/**
 * EN: Test suite for the Express app factory.
 * ES: Suite de pruebas de la factoría de la app Express.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('createApp', () => {
	const OLD_ENV = process.env;

	/**
	 * EN: Isolates the suite from the local env before each test.
	 * ES: Aísla la suite del entorno local antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		process.env = { ...OLD_ENV };
		delete process.env.CORS_ORIGIN;
	});

	/**
	 * EN: Restores the original env after the suite.
	 * ES: Restaura el entorno original después de la suite.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterAll(() => {
		process.env = OLD_ENV;
	});

	/**
	 * EN: Builds an API client over a fresh app.
	 * ES: Construye un cliente API sobre una app nueva.
	 * @returns EN: Test client. / ES: Cliente de pruebas.
	 */
	const client = () => api(createApp());

	/**
	 * EN: Answers at the root with the API envelope.
	 * ES: Responde en la raíz con la envoltura de la API.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('responde en la raíz con la envoltura de la API', async () => {
		const res = await client().get('/');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			name: 'Transcendence API',
			version: '0.0.1',
			docs: '/api',
		});
	});

	/**
	 * EN: Hides the X-Powered-By header.
	 * ES: No expone la cabecera X-Powered-By.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('no expone la cabecera X-Powered-By', async () => {
		const res = await client().get('/');
		expect(res.headers['x-powered-by']).toBeUndefined();
	});

	/**
	 * EN: Applies the helmet headers.
	 * ES: Aplica las cabeceras de helmet.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('aplica cabeceras de helmet', async () => {
		const res = await client().get('/');
		expect(res.headers['x-content-type-options']).toBe('nosniff');
	});

	/**
	 * EN: Exposes open CORS without CORS_ORIGIN.
	 * ES: Expone CORS abierto sin CORS_ORIGIN.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('expone CORS abierto sin CORS_ORIGIN', async () => {
		const res = await client().get('/').set('Origin', 'http://localhost:3001');
		expect(res.headers['access-control-allow-origin']).toBe('*');
	});

	/**
	 * EN: Rejects bodies over the 100kb limit with 413.
	 * ES: Rechaza con 413 un body por encima del límite de 100kb.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rechaza con 413 un body por encima del límite de 100kb', async () => {
		const res = await client()
			.post('/api/auth/login')
			.send({ email: 'a@b.com', password: 'x'.repeat(120_000) });

		expect(res.status).toBe(413);
		expect(apiError(res).code).toBe('PAYLOAD_TOO_LARGE');
	});

	/**
	 * EN: Rejects malformed JSON bodies with 400.
	 * ES: Rechaza con 400 un body JSON malformado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rechaza con 400 un body JSON malformado', async () => {
		const res = await client()
			.post('/api/auth/login')
			.set('Content-Type', 'application/json')
			.send('{"email":');

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});

	/**
	 * EN: Answers 404 with the error envelope on unknown routes.
	 * ES: Devuelve 404 con el sobre de error en rutas desconocidas.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('devuelve 404 con el sobre de error en rutas desconocidas', async () => {
		const res = await client().get('/no/existe');

		expect(res.status).toBe(404);
		expect(apiError(res)).toEqual({
			code: 'NOT_FOUND',
			message: 'Route not found: GET /no/existe',
		});
	});

	/**
	 * EN: Test suite with CORS_ORIGIN fixed.
	 * ES: Suite de pruebas con CORS_ORIGIN fijado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('con CORS_ORIGIN fijado', () => {
		/**
		 * EN: Fixes CORS_ORIGIN before each test.
		 * ES: Fija CORS_ORIGIN antes de cada test.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(() => {
			process.env.CORS_ORIGIN =
				'https://app.example.com, https://admin.example.com/';
		});

		/**
		 * EN: Reflects only the allowed origins.
		 * ES: Refleja solo los orígenes permitidos.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('refleja solo los orígenes permitidos', async () => {
			const restricted = api(createApp());

			const ok = await restricted
				.get('/')
				.set('Origin', 'https://app.example.com');
			expect(ok.headers['access-control-allow-origin']).toBe(
				'https://app.example.com',
			);

			const bad = await restricted
				.get('/')
				.set('Origin', 'https://evil.example.com');
			expect(bad.headers['access-control-allow-origin']).toBeUndefined();
		});
	});
});
