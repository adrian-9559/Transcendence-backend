import { ApiError } from '../common/http/api-error';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
	pingSupabase,
	resetSupabaseClient,
} from './supabase.client';

/**
 * Tests herméticos: env dummy + `fetch` mockeado, cero red.
 * `createClient()` no hace peticiones al construirse.
 */
/**
 * EN: Test suite for the Supabase client factory.
 * ES: Suite de pruebas de la factoría del cliente Supabase.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('supabase.client', () => {
	const OLD_ENV = process.env;

	/**
	 * EN: Installs a dummy env before each test.
	 * ES: Instala un entorno ficticio antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		process.env = {
			...OLD_ENV,
			SUPABASE_URL: 'https://test.supabase.co',
			SUPABASE_ANON_KEY: 'test-key',
			PORT: '3000',
		};
		resetSupabaseClient();
	});

	/**
	 * EN: Restores clients and mocks after each test.
	 * ES: Restaura clientes y mocks después de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterEach(() => {
		resetSupabaseClient();
		jest.restoreAllMocks();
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
	 * EN: Test suite for the anon client.
	 * ES: Suite de pruebas del cliente anónimo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getSupabaseClient', () => {
		/**
		 * EN: Builds a client from the env.
		 * ES: Construye un cliente desde el entorno.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('builds a client from the env', () => {
			expect(getSupabaseClient()).toBeDefined();
		});

		/**
		 * EN: Caches the client across calls.
		 * ES: Cachea el cliente entre llamadas.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('caches the client across calls', () => {
			expect(getSupabaseClient()).toBe(getSupabaseClient());
		});

		/**
		 * EN: Rebuilds the client after a reset.
		 * ES: Reconstruye el cliente después de un reset.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('rebuilds it after a reset (tests)', () => {
			const first = getSupabaseClient();
			resetSupabaseClient();
			expect(getSupabaseClient()).not.toBe(first);
		});

		/**
		 * EN: Fails fast without a valid env.
		 * ES: Falla rápido sin un entorno válido.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('fails fast without a valid env', () => {
			process.env.SUPABASE_URL = 'no-es-una-url';
			expect(() => getSupabaseClient()).toThrow(/SUPABASE_URL/);
		});
	});

	/**
	 * EN: Test suite for the admin client.
	 * ES: Suite de pruebas del cliente de administración.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getSupabaseAdminClient', () => {
		const SERVICE_KEY = 'test-service-role-key';

		/**
		 * EN: Installs the service role key before each test.
		 * ES: Instala la clave de service role antes de cada test.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(() => {
			process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
		});

		/**
		 * EN: Builds an admin client from the env.
		 * ES: Construye un cliente de administración desde el entorno.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('builds an admin client from the env', () => {
			expect(getSupabaseAdminClient()).toBeDefined();
		});

		/**
		 * EN: Caches the admin client separately from the anon one.
		 * ES: Cachea el cliente admin por separado del anónimo.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('caches it separately from the anon client', () => {
			expect(getSupabaseAdminClient()).toBe(getSupabaseAdminClient());
			expect(getSupabaseAdminClient()).not.toBe(getSupabaseClient());
		});

		/**
		 * EN: Throws 500 without the service role key.
		 * ES: Lanza 500 sin la clave de service role.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 500 without the service role key', () => {
			delete process.env.SUPABASE_SERVICE_ROLE_KEY;
			expect(() => getSupabaseAdminClient()).toThrow(ApiError);
			try {
				getSupabaseAdminClient();
			} catch (err) {
				expect((err as ApiError).status).toBe(500);
				expect((err as ApiError).message).toBe('Service configuration error');
			}
		});
	});

	/**
	 * EN: Test suite for the Auth health check.
	 * ES: Suite de pruebas de la comprobación de salud de Auth.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('pingSupabase', () => {
		/**
		 * EN: Calls the Auth health endpoint with the apikey header.
		 * ES: Llama al endpoint de salud de Auth con la cabecera apikey.
		 * @returns EN: Nothing. / ES: Nada.
		 */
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

		/**
		 * EN: Returns false on a non-ok response.
		 * ES: Devuelve false ante una respuesta no-ok.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns false on a non-ok response', async () => {
			jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false } as Response);
			await expect(pingSupabase()).resolves.toBe(false);
		});

		/**
		 * EN: Returns false on a network failure.
		 * ES: Devuelve false ante un fallo de red.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns false on a network failure', async () => {
			jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));
			await expect(pingSupabase()).resolves.toBe(false);
		});

		/**
		 * EN: Returns false when the env is invalid.
		 * ES: Devuelve false cuando el entorno no es válido.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns false when the env is invalid', async () => {
			process.env.SUPABASE_URL = 'no-es-una-url';
			await expect(pingSupabase()).resolves.toBe(false);
		});
	});
});
