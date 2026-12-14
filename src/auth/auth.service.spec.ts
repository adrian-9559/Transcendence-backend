import { logger } from '../common/logger';
import {
	supabaseSessionFixture,
	supabaseUserFixture,
} from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { useTestDatabase } from '../testing/database';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import {
	deleteAccount,
	getCurrentUser,
	getSettings,
	login,
	logout,
	mapDeleteError,
	mapLoginError,
	mapRegisterError,
	register,
	toPublicUser,
	toSession,
	updateSettings,
} from './auth.service';
import { loginErrorCodes } from '../models';
import { emptyProfileView } from '../profiles/profiles.repository';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

const signInWithPassword = jest.fn();
const getUser = jest.fn();
const signUp = jest.fn();
const deleteUser = jest.fn();
const listUsers = jest.fn();

/**
 * EN: Covers the auth.service suite.
 * ES: Cubre la suite auth.service.
 * @param ninguno
 * @returns EN: Nothing. / ES: Nada.
 */
describe('auth.service', () => {
	let testDb: TestDatabase;

	/**
	 * EN: Creates the test database and wires it for the suite.
	 * ES: Crea la base de datos de test y la conecta para la suite.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, supabaseUserFixture.id);
		useTestDatabase(testDb);
	});

	/**
	 * EN: Closes the test database after the suite.
	 * ES: Cierra la base de datos de test después de la suite.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterAll(async () => {
		await testDb.close();
	});

	/**
	 * EN: Seeds the test profile row for the fixture user.
	 * ES: Siembra la fila de perfil de test para el usuario fixture.
	 * @param theme EN: Theme to store. / ES: Tema a guardar.
	 * @param avatarShape EN: Avatar shape to store. / ES: Forma del avatar a guardar.
	 * @param avatarEyes EN: Avatar eyes to store. / ES: Ojos del avatar a guardar.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function seedProfile(
		theme: string,
		avatarShape: string,
		avatarEyes: string,
	): Promise<void> {
		await testDb.sql`insert into profiles
			(user_id, theme, avatar_shape, avatar_eyes)
			values (${supabaseUserFixture.id}, ${theme}, ${avatarShape}, ${avatarEyes})
			on conflict (user_id) do nothing`;
	}

	/**
	 * EN: Resets mocks and database state before each test.
	 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		process.env = {
			...process.env,
			SUPABASE_URL: 'https://test.supabase.co',
			SUPABASE_ANON_KEY: 'test-key',
			SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
		};
		await testDb.sql`delete from profiles`;
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser, signUp },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			auth: { admin: { deleteUser, listUsers } },
		} as never);
		signInWithPassword.mockReset();
		getUser.mockReset();
		signUp.mockReset();
		deleteUser.mockReset();
		listUsers.mockReset();
		listUsers.mockResolvedValue({ data: { users: [] }, error: null });
	});

	/**
	 * EN: Covers the login suite.
	 * ES: Cubre la suite login.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('login', () => {
		/**
		 * EN: Resets mocks and database state before each test.
		 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(() => {});

		/**
		 * EN: Covers "returns the public user and the session on success".
		 * ES: Cubre "returns the public user and the session on success".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns the public user and the session on success', async () => {
			signInWithPassword.mockResolvedValue({
				data: { user: supabaseUserFixture, session: supabaseSessionFixture },
				error: null,
			});

			const result = await login({
				email: 'ada@example.com',
				password: 'secreto',
			});

			expect(signInWithPassword).toHaveBeenCalledWith({
				email: 'ada@example.com',
				password: 'secreto',
			});
			expect(result).toEqual({
				user: {
					id: supabaseUserFixture.id,
					email: 'ada@example.com',
					name: null,
					theme: null,
					avatar: null,
					level: 1,
					avatarUrl: null,
					createdAt: '2024-01-01T00:00:00.000Z',
					lastSignInAt: '2024-06-01T10:00:00.000Z',
				},
				session: {
					accessToken: 'access-token-abc',
					refreshToken: 'refresh-token-xyz',
					tokenType: 'bearer',
					expiresIn: 3600,
					expiresAt: 1717236000,
				},
			});
		});

		/**
		 * EN: Covers "brings the stored settings inside the user".
		 * ES: Cubre "brings the stored settings inside the user".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('brings the stored settings inside the user', async () => {
			await seedProfile('violet', 'Hex flat', 'Stars');
			signInWithPassword.mockResolvedValue({
				data: { user: supabaseUserFixture, session: supabaseSessionFixture },
				error: null,
			});

			const result = await login({
				email: 'ada@example.com',
				password: 'secreto',
			});

			expect(result.user).toMatchObject({
				theme: 'violet',
				avatar: { shape: 'Hex flat', eyes: 'Stars', color: 'mono' },
			});
		});

		/**
		 * EN: Covers "throws 401 on invalid credentials".
		 * ES: Cubre "throws 401 on invalid credentials".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 401 on invalid credentials', async () => {
			signInWithPassword.mockResolvedValue({
				data: { user: null, session: null },
				error: { code: 'invalid_credentials', status: 400 },
			});
			await expect(
				login({ email: 'a@b.com', password: 'x' }),
			).rejects.toMatchObject({
				status: 401,
			});
		});

		/**
		 * EN: Covers "throws 500 when the response is incomplete".
		 * ES: Cubre "throws 500 when the response is incomplete".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 500 when the response is incomplete', async () => {
			signInWithPassword.mockResolvedValue({
				data: { user: supabaseUserFixture, session: null },
				error: null,
			});
			await expect(
				login({ email: 'a@b.com', password: 'x' }),
			).rejects.toMatchObject({
				status: 500,
			});
		});

		/**
		 * EN: Covers "resolves a username to its email, case-insensitively".
		 * ES: Cubre "resolves a username to its email, case-insensitively".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('resolves a username to its email, case-insensitively', async () => {
			listUsers.mockResolvedValue({
				data: {
					users: [
						{
							...supabaseUserFixture,
							email: 'ada@example.com',
							user_metadata: { name: 'Ada Lovelace' },
						},
					],
				},
				error: null,
			});
			signInWithPassword.mockResolvedValue({
				data: { user: supabaseUserFixture, session: supabaseSessionFixture },
				error: null,
			});

			const result = await login({ username: 'ADA LOVELACE', password: 'x' });

			expect(signInWithPassword).toHaveBeenCalledWith({
				email: 'ada@example.com',
				password: 'x',
			});
			expect(result.session?.accessToken).toBe('access-token-abc');
		});

		/**
		 * EN: Covers "throws 401 for an unknown username without calling sign-in".
		 * ES: Cubre "throws 401 for an unknown username without calling sign-in".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 401 for an unknown username without calling sign-in', async () => {
			await expect(
				login({ username: 'nadie', password: 'x' }),
			).rejects.toMatchObject({
				status: 401,
				code: 'INVALID_CREDENTIALS',
			});
			expect(signInWithPassword).not.toHaveBeenCalled();
		});

		/**
		 * EN: Covers "throws 401 for an ambiguous username (legacy duplicates)".
		 * ES: Cubre "throws 401 for an ambiguous username (legacy duplicates)".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 401 for an ambiguous username (legacy duplicates)', async () => {
			listUsers.mockResolvedValue({
				data: {
					users: [
						{
							...supabaseUserFixture,
							email: 'ada@example.com',
							user_metadata: { name: 'Ada' },
						},
						{
							...supabaseUserFixture,
							id: '22222222-2222-4222-8222-222222222222',
							email: 'otra@example.com',
							user_metadata: { name: 'ada' },
						},
					],
				},
				error: null,
			});
			await expect(
				login({ username: 'ada', password: 'x' }),
			).rejects.toMatchObject({ status: 401 });
			expect(signInWithPassword).not.toHaveBeenCalled();
		});
	});

	/**
	 * EN: Covers the register suite.
	 * ES: Cubre la suite register.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('register', () => {
		const input = {
			email: 'ada@example.com',
			password: 'Secreto-Seguro1',
			name: 'Ada Lovelace',
		};
		const namedUser = {
			...supabaseUserFixture,
			user_metadata: { name: 'Ada Lovelace' },
		} as never;

		/**
		 * EN: Covers "sends the name in user_metadata and returns user and session".
		 * ES: Cubre "sends the name in user_metadata and returns user and session".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('sends the name in user_metadata and returns user and session', async () => {
			signUp.mockResolvedValue({
				data: { user: namedUser, session: supabaseSessionFixture },
				error: null,
			});

			const result = await register(input);

			expect(signUp).toHaveBeenCalledWith({
				email: 'ada@example.com',
				password: 'Secreto-Seguro1',
				options: { data: { name: 'Ada Lovelace' } },
			});
			expect(result.user).toMatchObject({
				email: 'ada@example.com',
				name: 'Ada Lovelace',
			});
			expect(result.session?.accessToken).toBe('access-token-abc');
			expect(result.emailConfirmationRequired).toBe(false);
		});

		/**
		 * EN: Covers "returns a null session when email confirmation is required".
		 * ES: Cubre "returns a null session when email confirmation is required".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns a null session when email confirmation is required', async () => {
			signUp.mockResolvedValue({
				data: { user: namedUser, session: null },
				error: null,
			});

			const result = await register(input);

			expect(result.session).toBeNull();
			expect(result.emailConfirmationRequired).toBe(true);
			expect(result.user.name).toBe('Ada Lovelace');
		});

		/**
		 * EN: Covers "throws 409 when the email is already registered".
		 * ES: Cubre "throws 409 when the email is already registered".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 409 when the email is already registered', async () => {
			signUp.mockResolvedValue({
				data: { user: null, session: null },
				error: { code: 'user_already_exists', status: 422 },
			});
			await expect(register(input)).rejects.toMatchObject({ status: 409 });
		});

		/**
		 * EN: Covers "throws 500 when the response has no user".
		 * ES: Cubre "throws 500 when the response has no user".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 500 when the response has no user', async () => {
			signUp.mockResolvedValue({
				data: { user: null, session: supabaseSessionFixture },
				error: null,
			});
			await expect(register(input)).rejects.toMatchObject({ status: 500 });
		});

		/**
		 * EN: Covers "throws 409 when the name belongs to another account".
		 * ES: Cubre "throws 409 when the name belongs to another account".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 409 when the name belongs to another account', async () => {
			listUsers.mockResolvedValue({
				data: {
					users: [
						{
							...supabaseUserFixture,
							id: '22222222-2222-4222-8222-222222222222',
							user_metadata: { name: 'ada lovelace' },
						},
					],
				},
				error: null,
			});
			await expect(register(input)).rejects.toMatchObject({
				status: 409,
				code: 'CONFLICT',
			});
			expect(signUp).not.toHaveBeenCalled();
		});

		/**
		 * EN: Covers "throws 409 when the name is in the profiles table".
		 * ES: Cubre "throws 409 when the name is in the profiles table".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 409 when the name is in the profiles table', async () => {
			await createAuthUser(testDb.sql, '22222222-2222-4222-8222-222222222222');
			await testDb.sql`insert into profiles (user_id, name)
				values ('22222222-2222-4222-8222-222222222222', 'Ada Lovelace')`;
			await expect(register(input)).rejects.toMatchObject({ status: 409 });
			expect(signUp).not.toHaveBeenCalled();
		});

		/**
		 * EN: Covers "allows reusing the casing variant of no other name".
		 * ES: Cubre "allows reusing the casing variant of no other name".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('allows reusing the casing variant of no other name', async () => {
			signUp.mockResolvedValue({
				data: { user: namedUser, session: supabaseSessionFixture },
				error: null,
			});
			const result = await register({ ...input, email: 'otra@example.com' });
			expect(result.user.name).toBe('Ada Lovelace');
		});
	});

	/**
	 * EN: Covers the logout suite.
	 * ES: Cubre la suite logout.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('logout', () => {
		/**
		 * EN: Stubs the global fetch with a successful Auth response.
		 * ES: Sustituye el fetch global con una respuesta exitosa de Auth.
		 * @returns EN: Jest spy on global fetch. / ES: Espía Jest sobre el fetch global.
		 */
		const fetchMock = () =>
			jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);

		/**
		 * EN: Restores mocked globals after each test.
		 * ES: Restaura los globales mockeados después de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		afterEach(() => jest.restoreAllMocks());

		/**
		 * EN: Covers "calls the Auth logout endpoint with the user token".
		 * ES: Cubre "calls the Auth logout endpoint with the user token".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('calls the Auth logout endpoint with the user token', async () => {
			const spy = fetchMock();

			const result = await logout('access-token-abc');

			expect(spy).toHaveBeenCalledWith(
				'https://test.supabase.co/auth/v1/logout',
				{
					method: 'POST',
					headers: {
						apikey: 'test-key',
						Authorization: 'Bearer access-token-abc',
					},
				},
			);
			expect(result).toEqual({ loggedOut: true, scope: 'local' });
		});

		/**
		 * EN: Covers "appends scope=global when asked".
		 * ES: Cubre "appends scope=global when asked".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('appends scope=global when asked', async () => {
			const spy = fetchMock();

			const result = await logout('access-token-abc', 'global');

			expect(spy).toHaveBeenCalledWith(
				'https://test.supabase.co/auth/v1/logout?scope=global',
				expect.objectContaining({ method: 'POST' }),
			);
			expect(result).toEqual({ loggedOut: true, scope: 'global' });
		});

		/**
		 * EN: Covers "throws 401 when the provider rejects the token".
		 * ES: Cubre "throws 401 when the provider rejects the token".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 401 when the provider rejects the token', async () => {
			jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: false, status: 401 } as Response);

			await expect(logout('caducado')).rejects.toMatchObject({ status: 401 });
		});

		/**
		 * EN: Covers "throws 429 when the provider rate-limits".
		 * ES: Cubre "throws 429 when the provider rate-limits".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 429 when the provider rate-limits', async () => {
			jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: false, status: 429 } as Response);

			await expect(logout('token')).rejects.toMatchObject({ status: 429 });
		});

		/**
		 * EN: Covers "throws 503 when the provider is down".
		 * ES: Cubre "throws 503 when the provider is down".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 503 when the provider is down', async () => {
			jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: false, status: 502 } as Response);

			await expect(logout('token')).rejects.toMatchObject({ status: 503 });
		});

		/**
		 * EN: Covers "throws 503 on network failure".
		 * ES: Cubre "throws 503 on network failure".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 503 on network failure', async () => {
			jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));

			await expect(logout('token')).rejects.toMatchObject({ status: 503 });
		});

		/**
		 * EN: Covers "throws 400 on any other provider error".
		 * ES: Cubre "throws 400 on any other provider error".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 400 on any other provider error', async () => {
			jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: false, status: 418 } as Response);

			await expect(logout('token')).rejects.toMatchObject({ status: 400 });
		});
	});

	/**
	 * EN: Covers the deleteAccount suite.
	 * ES: Cubre la suite deleteAccount.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('deleteAccount', () => {
		const userId = '11111111-1111-4111-8111-111111111111';

		/**
		 * EN: Covers "deletes the user through the admin API".
		 * ES: Cubre "deletes the user through the admin API".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('deletes the user through the admin API', async () => {
			deleteUser.mockResolvedValue({
				data: { user: supabaseUserFixture },
				error: null,
			});

			const result = await deleteAccount(userId);

			expect(deleteUser).toHaveBeenCalledWith(userId);
			expect(result).toEqual({ deleted: true, userId });
		});

		/**
		 * EN: Covers "is idempotent when the user is already gone".
		 * ES: Cubre "is idempotent when the user is already gone".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('is idempotent when the user is already gone', async () => {
			deleteUser.mockResolvedValue({
				data: { user: null },
				error: { code: 'user_not_found', status: 404 },
			});

			await expect(deleteAccount(userId)).resolves.toEqual({
				deleted: true,
				userId,
			});
		});

		/**
		 * EN: Covers "is idempotent on a 404 without a known code".
		 * ES: Cubre "is idempotent on a 404 without a known code".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('is idempotent on a 404 without a known code', async () => {
			deleteUser.mockResolvedValue({
				data: { user: null },
				error: { status: 404, message: 'User does not exist' },
			});

			await expect(deleteAccount(userId)).resolves.toEqual({
				deleted: true,
				userId,
			});
		});

		/**
		 * EN: Covers "is idempotent on a bare 404".
		 * ES: Cubre "is idempotent on a bare 404".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('is idempotent on a bare 404', async () => {
			deleteUser.mockResolvedValue({
				data: { user: null },
				error: { status: 404 },
			});

			await expect(deleteAccount(userId)).resolves.toEqual({
				deleted: true,
				userId,
			});
		});

		/**
		 * EN: Covers "throws 500 on an invalid service role key".
		 * ES: Cubre "throws 500 on an invalid service role key".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 500 on an invalid service role key', async () => {
			deleteUser.mockResolvedValue({
				data: { user: null },
				error: { code: 'invalid_api_key', status: 401 },
			});

			await expect(deleteAccount(userId)).rejects.toMatchObject({
				status: 500,
			});
		});
	});

	/**
	 * EN: Covers the getSettings suite.
	 * ES: Cubre la suite getSettings.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getSettings', () => {
		/**
		 * EN: Covers "extracts theme and avatar from an already validated user".
		 * ES: Cubre "extracts theme and avatar from an already validated user".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('extracts theme and avatar from an already validated user', () => {
			expect(
				getSettings({
					id: '11111111-1111-4111-8111-111111111111',
					email: 'ada@example.com',
					name: 'Ada',
					theme: 'acid',
					avatar: { shape: 'Ghost', eyes: 'Sparkles', color: 'violet' },
					level: 3,
					avatarUrl: null,
					createdAt: '2024-01-01T00:00:00.000Z',
					lastSignInAt: null,
				}),
			).toEqual({
				theme: 'acid',
				avatar: { shape: 'Ghost', eyes: 'Sparkles', color: 'violet' },
			});
		});
	});

	/**
	 * EN: Covers the updateSettings suite.
	 * ES: Cubre la suite updateSettings.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('updateSettings', () => {
		/**
		 * EN: Resets mocks and database state before each test.
		 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(() => {
			getUser.mockResolvedValue({
				data: { user: supabaseUserFixture },
				error: null,
			});
		});

		/**
		 * EN: Covers "merges the input with the stored row and upserts it".
		 * ES: Cubre "merges the input with the stored row and upserts it".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('merges the input with the stored row and upserts it', async () => {
			await seedProfile('violet', 'Hex flat', 'Stars');

			const result = await updateSettings('access-token-abc', {
				theme: 'magenta',
			});

			const rows = await testDb.sql<
				{ theme: string; avatar_shape: string; avatar_eyes: string }[]
			>`select theme, avatar_shape, avatar_eyes from profiles
				where user_id = ${supabaseUserFixture.id}`;
			expect(rows).toEqual([
				{ theme: 'magenta', avatar_shape: 'Hex flat', avatar_eyes: 'Stars' },
			]);
			expect(result).toEqual({
				theme: 'magenta',
				avatar: { shape: 'Hex flat', eyes: 'Stars', color: 'mono' },
			});
		});

		/**
		 * EN: Covers "throws 401 when the token is rejected before touching profiles".
		 * ES: Cubre "throws 401 when the token is rejected before touching profiles".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 401 when the token is rejected before touching profiles', async () => {
			getUser.mockResolvedValue({
				data: { user: null },
				error: { message: 'invalid' },
			});

			await expect(
				updateSettings('caducado', { theme: 'cyan' }),
			).rejects.toMatchObject({ status: 401 });
			const rows = await testDb.sql`select 1 from profiles`;
			expect(rows).toHaveLength(0);
		});
	});

	/**
	 * EN: Covers the getCurrentUser suite.
	 * ES: Cubre la suite getCurrentUser.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getCurrentUser', () => {
		/**
		 * EN: Resets mocks and database state before each test.
		 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(async () => {
			await testDb.sql`delete from profiles`;
		});

		/**
		 * EN: Covers "resolves the user behind a valid token".
		 * ES: Cubre "resolves the user behind a valid token".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('resolves the user behind a valid token', async () => {
			getUser.mockResolvedValue({
				data: { user: supabaseUserFixture },
				error: null,
			});
			const user = await getCurrentUser('token');
			expect(getUser).toHaveBeenCalledWith('token');
			expect(user.email).toBe('ada@example.com');
		});

		/**
		 * EN: Covers "throws 401 when the token is rejected".
		 * ES: Cubre "throws 401 when the token is rejected".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 401 when the token is rejected', async () => {
			getUser.mockResolvedValue({
				data: { user: null },
				error: { message: 'invalid' },
			});
			await expect(getCurrentUser('malo')).rejects.toMatchObject({
				status: 401,
			});
		});

		/**
		 * EN: Covers "throws 401 when there is no user but no error".
		 * ES: Cubre "throws 401 when there is no user but no error".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 401 when there is no user but no error', async () => {
			getUser.mockResolvedValue({ data: { user: null }, error: null });
			await expect(getCurrentUser('raro')).rejects.toMatchObject({
				status: 401,
			});
		});
	});

	/**
	 * EN: Covers the toPublicUser suite.
	 * ES: Cubre la suite toPublicUser.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('toPublicUser', () => {
		/**
		 * EN: Covers "never leaks supabase auth metadata".
		 * ES: Cubre "never leaks supabase auth metadata".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('never leaks supabase auth metadata', () => {
			const user = toPublicUser(
				supabaseUserFixture,
				emptyProfileView(),
			) as Record<string, unknown>;
			expect(Object.keys(user).sort()).toEqual([
				'avatar',
				'avatarUrl',
				'createdAt',
				'email',
				'id',
				'lastSignInAt',
				'level',
				'name',
				'theme',
			]);
			expect(user.app_metadata).toBeUndefined();
			expect(user.raw_app_meta_data).toBeUndefined();
		});

		/**
		 * EN: Covers "maps a missing email to an empty string".
		 * ES: Cubre "maps a missing email to an empty string".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('maps a missing email to an empty string', () => {
			const user = toPublicUser(
				{
					...supabaseUserFixture,
					email: undefined,
				},
				emptyProfileView(),
			);
			expect(user.email).toBe('');
		});

		/**
		 * EN: Covers "maps a missing last sign-in to null".
		 * ES: Cubre "maps a missing last sign-in to null".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('maps a missing last sign-in to null', () => {
			const user = toPublicUser(
				{
					...supabaseUserFixture,
					last_sign_in_at: undefined,
				},
				emptyProfileView(),
			);
			expect(user.lastSignInAt).toBeNull();
		});

		/**
		 * EN: Covers "maps the name from user_metadata".
		 * ES: Cubre "maps the name from user_metadata".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('maps the name from user_metadata', () => {
			const user = toPublicUser(
				{
					...supabaseUserFixture,
					user_metadata: { name: 'Ada Lovelace' },
				},
				emptyProfileView(),
			);
			expect(user.name).toBe('Ada Lovelace');
		});

		/**
		 * EN: Covers "maps a missing name to null".
		 * ES: Cubre "maps a missing name to null".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('maps a missing name to null', () => {
			expect(
				toPublicUser(supabaseUserFixture, emptyProfileView()).name,
			).toBeNull();
		});

		/**
		 * EN: Covers "maps a blank or non-string name to null, never a 500".
		 * ES: Cubre "maps a blank or non-string name to null, never a 500".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('maps a blank or non-string name to null, never a 500', () => {
			for (const name of ['   ', 42, null, undefined]) {
				const user = toPublicUser(
					{
						...supabaseUserFixture,
						user_metadata: { name },
					},
					emptyProfileView(),
				);
				expect(user.name).toBeNull();
			}
		});

		/**
		 * EN: Covers "attaches the settings from the profiles table".
		 * ES: Cubre "attaches the settings from the profiles table".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('attaches the settings from the profiles table', () => {
			const user = toPublicUser(supabaseUserFixture, {
				...emptyProfileView(),
				theme: 'violet',
				avatar: { shape: 'Hex flat', eyes: 'Stars', color: 'mono' },
			});
			expect(user.theme).toBe('violet');
			expect(user.avatar).toEqual({
				shape: 'Hex flat',
				eyes: 'Stars',
				color: 'mono',
			});
		});

		/**
		 * EN: Covers "maps an absent user_metadata to a null name, never a 500".
		 * ES: Cubre "maps an absent user_metadata to a null name, never a 500".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('maps an absent user_metadata to a null name, never a 500', () => {
			const user = toPublicUser(
				{
					...supabaseUserFixture,
					user_metadata: undefined,
				},
				emptyProfileView(),
			);
			expect(user.name).toBeNull();
		});
	});

	/**
	 * EN: Covers the toSession suite.
	 * ES: Cubre la suite toSession.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('toSession', () => {
		/**
		 * EN: Covers "falls back to 0 when the session has no expiry timestamp".
		 * ES: Cubre "falls back to 0 when the session has no expiry timestamp".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('falls back to 0 when the session has no expiry timestamp', () => {
			const session = toSession({
				access_token: 'a',
				refresh_token: 'r',
				token_type: 'bearer',
				expires_in: 3600,
			} as never);
			expect(session.expiresAt).toBe(0);
		});
	});

	/**
	 * EN: Covers the mapLoginError suite.
	 * ES: Cubre la suite mapLoginError.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('mapLoginError', () => {
		/**
		 * EN: Resets mocks and database state before each test.
		 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(() =>
			jest.spyOn(logger, 'warn').mockImplementation(() => undefined),
		);
		/**
		 * EN: Restores mocked globals after each test.
		 * ES: Restaura los globales mockeados después de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		afterEach(() => jest.restoreAllMocks());

		/**
		 * EN: Covers this case.
		 * ES: Cubre este caso.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it.each([
			[{ code: 'invalid_credentials' }, 401, 'INVALID_CREDENTIALS'],
			[{ code: 'user_not_found' }, 401, 'INVALID_CREDENTIALS'],
			[{ code: 'email_exists' }, 401, 'INVALID_CREDENTIALS'],
			[{ code: 'email_not_confirmed' }, 403, 'EMAIL_NOT_CONFIRMED'],
			[{ code: 'user_banned' }, 403, 'ACCOUNT_DISABLED'],
			[{ code: 'too_many_requests' }, 429, 'TOO_MANY_REQUESTS'],
			[{ code: 'over_request_rate_limit' }, 429, 'TOO_MANY_REQUESTS'],
			[{ code: 'email_provider_disabled' }, 503, 'SERVICE_UNAVAILABLE'],
			[{ status: 429 }, 429, 'TOO_MANY_REQUESTS'],
			[{ status: 503 }, 503, 'SERVICE_UNAVAILABLE'],
			[{}, 401, 'INVALID_CREDENTIALS'],
		])('maps %p to %i %s', (error, status, code) => {
			const mapped = mapLoginError(error);
			expect(mapped.status).toBe(status);
			expect(mapped.code).toBe(code);
		});

		/**
		 * EN: Covers "never reveals that an email exists".
		 * ES: Cubre "never reveals that an email exists".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('never reveals that an email exists', () => {
			expect(mapLoginError({ code: 'email_exists' }).message).toBe(
				mapLoginError({ code: 'invalid_credentials' }).message,
			);
			expect(mapLoginError({ code: 'user_not_found' }).code).toBe(
				mapLoginError({ code: 'invalid_credentials' }).code,
			);
		});

		/**
		 * EN: Covers "falls back to the provider message when there is no code".
		 * ES: Cubre "falls back to the provider message when there is no code".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('falls back to the provider message when there is no code', () => {
			expect(mapLoginError({ message: 'Email not confirmed' }).code).toBe(
				'EMAIL_NOT_CONFIRMED',
			);
			expect(mapLoginError({ message: 'User is banned' }).code).toBe(
				'ACCOUNT_DISABLED',
			);
		});

		/**
		 * EN: Covers "pasa el mensaje del proveedor si el email no es válido".
		 * ES: Cubre "pasa el mensaje del proveedor si el email no es válido".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('pasa el mensaje del proveedor si el email no es válido', () => {
			const mapped = mapLoginError({
				code: 'validation_failed',
				status: 400,
				message: 'Email address is invalid',
			});
			expect(mapped.status).toBe(400);
			expect(mapped.code).toBe('BAD_REQUEST');
			expect(mapped.message).toBe('Email address is invalid');
			expect(mapLoginError({ code: 'validation_failed' }).message).toBe(
				'Invalid email or password',
			);
		});

		/**
		 * EN: Covers "has a message for every login error code".
		 * ES: Cubre "has a message for every login error code".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('has a message for every login error code', () => {
			for (const code of loginErrorCodes) {
				const mapped = mapLoginError({
					code:
						code === 'INVALID_CREDENTIALS'
							? 'invalid_credentials'
							: code === 'EMAIL_NOT_CONFIRMED'
								? 'email_not_confirmed'
								: 'user_banned',
				});
				expect(mapped.code).toBe(code);
				expect(mapped.message).toBeTruthy();
			}
		});

		/**
		 * EN: Covers "logs the real supabase code".
		 * ES: Cubre "logs the real supabase code".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('logs the real supabase code', () => {
			mapLoginError({ code: 'email_not_confirmed' });
			expect(logger.warn).toHaveBeenCalledWith(
				expect.stringContaining('email_not_confirmed'),
			);
		});
	});

	/**
	 * EN: Covers the mapRegisterError suite.
	 * ES: Cubre la suite mapRegisterError.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('mapRegisterError', () => {
		/**
		 * EN: Resets mocks and database state before each test.
		 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(() =>
			jest.spyOn(logger, 'warn').mockImplementation(() => undefined),
		);
		/**
		 * EN: Restores mocked globals after each test.
		 * ES: Restaura los globales mockeados después de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		afterEach(() => jest.restoreAllMocks());

		/**
		 * EN: Covers this case.
		 * ES: Cubre este caso.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it.each([
			[{ code: 'user_already_exists' }, 409],
			[{ code: 'email_exists' }, 409],
			[{ status: 422, message: 'User already registered' }, 409],
			[{ status: 422, message: 'Email address already exists' }, 409],
			[{ code: 'too_many_requests' }, 429],
			[{ status: 429 }, 429],
			[{ status: 503 }, 503],
			[{ code: 'weak_password', message: 'Password too short' }, 400],
			[{ status: 422, message: 'Something off' }, 400],
			[{ status: 422 }, 400],
			[{ code: 'unexpected' }, 400],
		])('maps %p to %i', (error, status) => {
			expect(mapRegisterError(error).status).toBe(status);
		});

		/**
		 * EN: Covers "falls back to a generic message on a 422 without one".
		 * ES: Cubre "falls back to a generic message on a 422 without one".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('falls back to a generic message on a 422 without one', () => {
			expect(mapRegisterError({ status: 422 }).message).toBe(
				'Password does not meet the requirements',
			);
		});

		/**
		 * EN: Covers "tells the user the email is taken".
		 * ES: Cubre "tells the user the email is taken".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('tells the user the email is taken', () => {
			expect(mapRegisterError({ code: 'user_already_exists' }).message).toBe(
				'This email is already registered',
			);
		});

		/**
		 * EN: Covers "passes the provider password message through".
		 * ES: Cubre "passes the provider password message through".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('passes the provider password message through', () => {
			expect(
				mapRegisterError({
					code: 'weak_password',
					message: 'Password should be at least 6 characters.',
				}).message,
			).toBe('Password should be at least 6 characters.');
		});

		/**
		 * EN: Covers "hides unknown provider messages behind a generic 400".
		 * ES: Cubre "hides unknown provider messages behind a generic 400".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('hides unknown provider messages behind a generic 400', () => {
			expect(mapRegisterError({ code: 'odd' }).message).toBe(
				'Registration failed',
			);
		});

		/**
		 * EN: Covers "passes other provider 4xx messages through".
		 * ES: Cubre "passes other provider 4xx messages through".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('passes other provider 4xx messages through', () => {
			expect(
				mapRegisterError({
					status: 400,
					message: 'Signups not allowed for this instance',
				}).message,
			).toBe('Signups not allowed for this instance');
		});

		/**
		 * EN: Covers "passes the provider rate-limit message through".
		 * ES: Cubre "passes the provider rate-limit message through".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('passes the provider rate-limit message through', () => {
			expect(
				mapRegisterError({
					status: 429,
					message: 'Email rate limit exceeded',
				}).message,
			).toBe('Email rate limit exceeded');
		});

		/**
		 * EN: Covers "falls back to a generic message on a 429 without one".
		 * ES: Cubre "falls back to a generic message on a 429 without one".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('falls back to a generic message on a 429 without one', () => {
			expect(mapRegisterError({ status: 429 }).message).toBe(
				'Too many attempts. Try again later',
			);
		});
	});

	/**
	 * EN: Covers the mapDeleteError suite.
	 * ES: Cubre la suite mapDeleteError.
	 * @param ninguno
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('mapDeleteError', () => {
		/**
		 * EN: Resets mocks and database state before each test.
		 * ES: Reinicia los mocks y el estado de la base de datos antes de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		beforeEach(() =>
			jest.spyOn(logger, 'warn').mockImplementation(() => undefined),
		);
		/**
		 * EN: Restores mocked globals after each test.
		 * ES: Restaura los globales mockeados después de cada test.
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		afterEach(() => jest.restoreAllMocks());

		/**
		 * EN: Covers "maps %p to %i".
		 * ES: Cubre "maps %p to %i".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it.each([
			[{ status: 429 }, 429],
			[{ status: 503 }, 503],
			[{ code: 'invalid_api_key', status: 401 }, 500],
			[{ code: 'unexpected' }, 500],
		])('maps %p to %i', (error, status) => {
			expect(mapDeleteError(error).status).toBe(status);
		});

		/**
		 * EN: Covers "hides misconfiguration details behind a generic 500".
		 * ES: Cubre "hides misconfiguration details behind a generic 500".
		 * @param ninguno
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('hides misconfiguration details behind a generic 500', () => {
			expect(
				mapDeleteError({ code: 'invalid_api_key', status: 401 }).message,
			).toBe('Account deletion failed');
		});
	});
});
