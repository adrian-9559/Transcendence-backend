import { createApp } from '../src/app';
import { api, apiError, data } from '../src/testing/api.client';

describe('API (e2e)', () => {
	const client = api(createApp());

	it('GET / responde 200 con la envoltura de la API', async () => {
		const res = await client.get('/');

		expect(res.status).toBe(200);
		expect(data<{ name: string }>(res).name).toBe('Transcendence API');
	});

	it('GET /no-existe responde 404 con el sobre de error', async () => {
		const res = await client.get('/no-existe');

		expect(res.status).toBe(404);
		expect(apiError(res)).toEqual({
			code: 'NOT_FOUND',
			message: 'Route not found: GET /no-existe',
		});
	});

	it('POST /api/auth/login sin body responde 400, no 500', async () => {
		const res = await client.post('/api/auth/login');

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});
});
