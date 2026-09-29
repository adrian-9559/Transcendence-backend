import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import { pingSupabase } from '../supabase/supabase.client';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

const client = api(createApp());

describe('GET /health', () => {
	beforeEach(() => {
		jest.mocked(pingSupabase).mockReset();
	});

	it('200 cuando Supabase responde', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(true);

		const res = await client.get('/health');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ status: 'ok', supabase: 'connected' });
	});

	it('503 cuando Supabase está inalcanzable', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(false);

		const res = await client.get('/health');

		expect(res.status).toBe(503);
		expect(apiError(res)).toEqual({
			code: 'SERVICE_UNAVAILABLE',
			message: 'Supabase is unreachable',
		});
	});
});
