import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import { pingSupabase } from '../supabase/supabase.client';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

const client = api(createApp());

describe('GET /health (liveness)', () => {
	beforeEach(() => {
		jest.mocked(pingSupabase).mockReset();
	});

	it('200 sin consultar a Supabase', async () => {
		const res = await client.get('/health');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ status: 'ok' });
		expect(jest.mocked(pingSupabase)).not.toHaveBeenCalled();
	});

	it('200 aunque Supabase esté caído', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(false);

		const res = await client.get('/health');

		expect(res.status).toBe(200);
		expect(jest.mocked(pingSupabase)).not.toHaveBeenCalled();
	});
});

describe('GET /health/ready (readiness)', () => {
	beforeEach(() => {
		jest.mocked(pingSupabase).mockReset();
	});

	it('200 cuando Supabase responde', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(true);

		const res = await client.get('/health/ready');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ status: 'ok', supabase: 'connected' });
	});

	it('503 cuando Supabase está inalcanzable', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(false);

		const res = await client.get('/health/ready');

		expect(res.status).toBe(503);
		expect(apiError(res)).toEqual({
			code: 'SERVICE_UNAVAILABLE',
			message: 'Supabase is unreachable',
		});
	});
});
