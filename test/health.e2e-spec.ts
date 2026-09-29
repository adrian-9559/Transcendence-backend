import { createApp } from '../src/app';
import { api, apiError, data } from '../src/testing/api.client';
import { pingSupabase } from '../src/supabase/supabase.client';

jest.mock('../src/supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

const client = api(createApp());

describe('Health (e2e)', () => {
	beforeEach(() => {
		jest.mocked(pingSupabase).mockReset();
	});

	it('/health (GET) responde 200 sin depender de Supabase', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(false);

		const res = await client.get('/health');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ status: 'ok' });
		expect(jest.mocked(pingSupabase)).not.toHaveBeenCalled();
	});

	it('/health/ready (GET) responde 200 cuando Supabase está accesible', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(true);

		const res = await client.get('/health/ready');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ status: 'ok', supabase: 'connected' });
	});

	it('/health/ready (GET) responde 503 cuando Supabase no responde', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(false);

		const res = await client.get('/health/ready');

		expect(res.status).toBe(503);
		expect(apiError(res).code).toBe('SERVICE_UNAVAILABLE');
	});
});
