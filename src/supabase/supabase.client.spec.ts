import { ApiError } from '../common/http/api-error';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
	getUserScopedClient,
	pingSupabase,
	resetSupabaseClient,
} from './supabase.client';

/**
 * Tests herméticos: env dummy + `fetch` mockeado, cero red.
 * `createClient()` no hace peticiones al construirse.
 */
describe('supabase.client', () => {
	const OLD_ENV = process.env;

	beforeEach(() => {
		process.env = {
			...OLD_ENV,
			SUPABASE_URL: 'https://test.supabase.co',
			SUPABASE_ANON_KEY: 'test-key',
			PORT: '3000',
		};
		resetSupabaseClient();
	});

	afterEach(() => {
		resetSupabaseClient();
		jest.restoreAllMocks();
	});

	afterAll(() => {
		process.env = OLD_ENV;
	});

	describe('getSupabaseClient', () => {
		it('builds a client from the env', () => {
			expect(getSupabaseClient()).toBeDefined();
		});

		it('caches the client across calls', () => {
			expect(getSupabaseClient()).toBe(getSupabaseClient());
		});

		it('rebuilds it after a reset (tests)', () => {
			const first = getSupabaseClient();
			resetSupabaseClient();
			expect(getSupabaseClient()).not.toBe(first);
		});

		it('fails fast without a valid env', () => {
			process.env.SUPABASE_URL = 'no-es-una-url';
			expect(() => getSupabaseClient()).toThrow(/SUPABASE_URL/);
		});
	});

	describe('getUserScopedClient', () => {
		it('builds a client without touching the network', () => {
			expect(getUserScopedClient('token-abc')).toBeDefined();
		});

		it('never caches: each token gets its own client', () => {
			expect(getUserScopedClient('token-a')).not.toBe(
				getUserScopedClient('token-a'),
			);
		});

		it('fails fast without a valid env', () => {
			process.env.SUPABASE_URL = 'no-es-una-url';
			expect(() => getUserScopedClient('token-abc')).toThrow(/SUPABASE_URL/);
		});
	});

	describe('getSupabaseAdminClient', () => {
		const SERVICE_KEY = 'test-service-role-key';

		beforeEach(() => {
			process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
		});

		it('builds an admin client from the env', () => {
			expect(getSupabaseAdminClient()).toBeDefined();
		});

		it('caches it separately from the anon client', () => {
			expect(getSupabaseAdminClient()).toBe(getSupabaseAdminClient());
			expect(getSupabaseAdminClient()).not.toBe(getSupabaseClient());
		});

		it('throws 500 without the service role key', () => {
			delete process.env.SUPABASE_SERVICE_ROLE_KEY;
			expect(() => getSupabaseAdminClient()).toThrow(ApiError);
			try {
				getSupabaseAdminClient();
			} catch (err) {
				expect((err as ApiError).status).toBe(500);
				// Neutro a propósito: no dice qué falta ni para qué, para
				// no orientar sobre la configuración interna.
				expect((err as ApiError).message).toBe('Service configuration error');
			}
		});
	});

	describe('pingSupabase', () => {
		it('calls the auth health endpoint with the apikey header', async () => {
			const fetchSpy = jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: true } as Response);

			await expect(pingSupabase()).resolves.toBe(true);
			expect(fetchSpy).toHaveBeenCalledWith(
				'https://test.supabase.co/auth/v1/health',
				{
					headers: { apikey: 'test-key' },
				},
			);
		});

		it('returns false on a non-ok response', async () => {
			jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false } as Response);
			await expect(pingSupabase()).resolves.toBe(false);
		});

		it('returns false on a network failure', async () => {
			jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));
			await expect(pingSupabase()).resolves.toBe(false);
		});

		it('returns false when the env is invalid', async () => {
			process.env.SUPABASE_URL = 'no-es-una-url';
			await expect(pingSupabase()).resolves.toBe(false);
		});
	});
});
