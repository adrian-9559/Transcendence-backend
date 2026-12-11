import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import { pingSupabase } from '../supabase/supabase.client';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

const client = api(createApp());

/**
 * EN: Groups the liveness probe cases.
 * ES: Agrupa los casos de la sonda de liveness.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /health (liveness)', () => {
	/**
	 * EN: Resets the pingSupabase mock before each liveness test.
	 * ES: Reinicia el mock de pingSupabase antes de cada test de liveness.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.mocked(pingSupabase).mockReset();
	});

	/**
	 * EN: Responds 200 without calling Supabase.
	 * ES: Responde 200 sin llamar a Supabase.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 sin consultar a Supabase', async () => {
		const res = await client.get('/health');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ status: 'ok' });
		expect(jest.mocked(pingSupabase)).not.toHaveBeenCalled();
	});

	/**
	 * EN: Responds 200 even when Supabase is down.
	 * ES: Responde 200 aunque Supabase esté caído.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 aunque Supabase esté caído', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(false);

		const res = await client.get('/health');

		expect(res.status).toBe(200);
		expect(jest.mocked(pingSupabase)).not.toHaveBeenCalled();
	});
});

/**
 * EN: Groups the readiness probe cases.
 * ES: Agrupa los casos de la sonda de readiness.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /health/ready (readiness)', () => {
	/**
	 * EN: Resets the pingSupabase mock before each readiness test.
	 * ES: Reinicia el mock de pingSupabase antes de cada test de readiness.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		jest.mocked(pingSupabase).mockReset();
	});

	/**
	 * EN: Responds 200 when Supabase answers.
	 * ES: Responde 200 cuando Supabase responde.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 cuando Supabase responde', async () => {
		jest.mocked(pingSupabase).mockResolvedValue(true);

		const res = await client.get('/health/ready');

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ status: 'ok', supabase: 'connected' });
	});

	/**
	 * EN: Responds 503 when Supabase is unreachable.
	 * ES: Responde 503 cuando Supabase está inalcanzable.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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
