import { createApp } from './app';
import { api, apiError, data } from './testing/api.client';

describe('createApp', () => {
	const app = createApp();
	const client = api(app);

	it('responde en la raíz con la envoltura de la API', async () => {
		const res = await client.get('/');

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			name: 'Transcendence API',
			version: '0.0.1',
			docs: '/api',
		});
	});

	it('no expone la cabecera X-Powered-By', async () => {
		const res = await client.get('/');
		expect(res.headers['x-powered-by']).toBeUndefined();
	});

	it('aplica cabeceras de helmet', async () => {
		const res = await client.get('/');
		expect(res.headers['x-content-type-options']).toBe('nosniff');
	});

	it('expone CORS', async () => {
		const res = await client.get('/').set('Origin', 'http://localhost:3001');
		expect(res.headers['access-control-allow-origin']).toBe('*');
	});

	it('valida un body grande en vez de reventar', async () => {
		const res = await client
			.post('/api/auth/login')
			.send({ email: 'a@b.com', password: 'x'.repeat(50_000) });

		expect(res.status).toBe(400);
	});

	it('devuelve 404 con el sobre de error en rutas desconocidas', async () => {
		const res = await client.get('/no/existe');

		expect(res.status).toBe(404);
		expect(apiError(res)).toEqual({
			code: 'NOT_FOUND',
			message: 'Route not found: GET /no/existe',
		});
	});
});
