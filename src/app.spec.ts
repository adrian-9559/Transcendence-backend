import { createApp } from './app';
import { api, apiError, data } from './testing/api.client';

describe('createApp', () => {
	const OLD_ENV = process.env;

	beforeEach(() => {
		// Los tests no dependen del .env local: sin CORS_ORIGIN la API
		// responde con CORS abierto.
		process.env = { ...OLD_ENV };
		delete process.env.CORS_ORIGIN;
	});

	afterAll(() => {
		process.env = OLD_ENV;
	});

	const client = () => api(createApp());

	it('responde en la raíz con la envoltura de la API', async () => {
		const res = await client().get('/');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			name: 'Transcendence API',
			version: '0.0.1',
			docs: '/api',
		});
	});

	it('no expone la cabecera X-Powered-By', async () => {
		const res = await client().get('/');
		expect(res.headers['x-powered-by']).toBeUndefined();
	});

	it('aplica cabeceras de helmet', async () => {
		const res = await client().get('/');
		expect(res.headers['x-content-type-options']).toBe('nosniff');
	});

	it('expone CORS abierto sin CORS_ORIGIN', async () => {
		const res = await client().get('/').set('Origin', 'http://localhost:3001');
		expect(res.headers['access-control-allow-origin']).toBe('*');
	});

	it('rechaza con 413 un body por encima del límite de 100kb', async () => {
		const res = await client()
			.post('/api/auth/login')
			.send({ email: 'a@b.com', password: 'x'.repeat(120_000) });

		expect(res.status).toBe(413);
		expect(apiError(res).code).toBe('PAYLOAD_TOO_LARGE');
	});

	it('rechaza con 400 un body JSON malformado', async () => {
		const res = await client()
			.post('/api/auth/login')
			.set('Content-Type', 'application/json')
			.send('{"email":');

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});

	it('devuelve 404 con el sobre de error en rutas desconocidas', async () => {
		const res = await client().get('/no/existe');

		expect(res.status).toBe(404);
		expect(apiError(res)).toEqual({
			code: 'NOT_FOUND',
			message: 'Route not found: GET /no/existe',
		});
	});

	describe('con CORS_ORIGIN fijado', () => {
		beforeEach(() => {
			process.env.CORS_ORIGIN =
				'https://app.example.com, https://admin.example.com/';
		});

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
