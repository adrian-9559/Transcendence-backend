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

describe('auth.service', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, supabaseUserFixture.id);
		useTestDatabase(testDb);
	});

	afterAll(async () => {
		await testDb.close();
	});

	/** Siembra la fila de ajustes del usuario de prueba. */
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

	describe('login', () => {
		beforeEach(() => {
			// Sin fila en `profiles`: es el caso de una cuenta nueva.
		});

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

		it('throws 401 for an unknown username without calling sign-in', async () => {
			await expect(
				login({ username: 'nadie', password: 'x' }),
			).rejects.toMatchObject({
				status: 401,
				code: 'INVALID_CREDENTIALS',
			});
			expect(signInWithPassword).not.toHaveBeenCalled();
		});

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

		it('throws 409 when the email is already registered', async () => {
			signUp.mockResolvedValue({
				data: { user: null, session: null },
				error: { code: 'user_already_exists', status: 422 },
			});
			await expect(register(input)).rejects.toMatchObject({ status: 409 });
		});

		it('throws 500 when the response has no user', async () => {
			signUp.mockResolvedValue({
				data: { user: null, session: supabaseSessionFixture },
				error: null,
			});
			await expect(register(input)).rejects.toMatchObject({ status: 500 });
		});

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

		it('throws 409 when the name is in the profiles table', async () => {
			await createAuthUser(testDb.sql, '22222222-2222-4222-8222-222222222222');
			await testDb.sql`insert into profiles (user_id, name)
				values ('22222222-2222-4222-8222-222222222222', 'Ada Lovelace')`;
			await expect(register(input)).rejects.toMatchObject({ status: 409 });
			expect(signUp).not.toHaveBeenCalled();
		});

		it('allows reusing the casing variant of no other name', async () => {
			signUp.mockResolvedValue({
				data: { user: namedUser, session: supabaseSessionFixture },
				error: null,
			});
			const result = await register({ ...input, email: 'otra@example.com' });
			expect(result.user.name).toBe('Ada Lovelace');
		});
	});

	describe('logout', () => {
		const fetchMock = () =>
			jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);

		afterEach(() => jest.restoreAllMocks());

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

		it('appends scope=global when asked', async () => {
			const spy = fetchMock();

			const result = await logout('access-token-abc', 'global');

			expect(spy).toHaveBeenCalledWith(
				'https://test.supabase.co/auth/v1/logout?scope=global',
				expect.objectContaining({ method: 'POST' }),
			);
			expect(result).toEqual({ loggedOut: true, scope: 'global' });
		});

		it('throws 401 when the provider rejects the token', async () => {
			jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: false, status: 401 } as Response);

			await expect(logout('caducado')).rejects.toMatchObject({ status: 401 });
		});

		it('throws 429 when the provider rate-limits', async () => {
			jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: false, status: 429 } as Response);

			await expect(logout('token')).rejects.toMatchObject({ status: 429 });
		});

		it('throws 503 when the provider is down', async () => {
			jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: false, status: 502 } as Response);

			await expect(logout('token')).rejects.toMatchObject({ status: 503 });
		});

		it('throws 503 on network failure', async () => {
			jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));

			await expect(logout('token')).rejects.toMatchObject({ status: 503 });
		});

		it('throws 400 on any other provider error', async () => {
			jest
				.spyOn(global, 'fetch')
				.mockResolvedValue({ ok: false, status: 418 } as Response);

			await expect(logout('token')).rejects.toMatchObject({ status: 400 });
		});
	});

	describe('deleteAccount', () => {
		const userId = '11111111-1111-4111-8111-111111111111';

		it('deletes the user through the admin API', async () => {
			deleteUser.mockResolvedValue({
				data: { user: supabaseUserFixture },
				error: null,
			});

			const result = await deleteAccount(userId);

			expect(deleteUser).toHaveBeenCalledWith(userId);
			expect(result).toEqual({ deleted: true, userId });
		});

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

	describe('getSettings', () => {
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

	describe('updateSettings', () => {
		beforeEach(() => {
			getUser.mockResolvedValue({
				data: { user: supabaseUserFixture },
				error: null,
			});
		});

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

	describe('getCurrentUser', () => {
		beforeEach(async () => {
			await testDb.sql`delete from profiles`;
		});

		it('resolves the user behind a valid token', async () => {
			getUser.mockResolvedValue({
				data: { user: supabaseUserFixture },
				error: null,
			});
			const user = await getCurrentUser('token');
			expect(getUser).toHaveBeenCalledWith('token');
			expect(user.email).toBe('ada@example.com');
		});

		it('throws 401 when the token is rejected', async () => {
			getUser.mockResolvedValue({
				data: { user: null },
				error: { message: 'invalid' },
			});
			await expect(getCurrentUser('malo')).rejects.toMatchObject({
				status: 401,
			});
		});

		it('throws 401 when there is no user but no error', async () => {
			getUser.mockResolvedValue({ data: { user: null }, error: null });
			await expect(getCurrentUser('raro')).rejects.toMatchObject({
				status: 401,
			});
		});
	});

	describe('toPublicUser', () => {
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

		it('maps a missing name to null', () => {
			expect(
				toPublicUser(supabaseUserFixture, emptyProfileView()).name,
			).toBeNull();
		});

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

	describe('toSession', () => {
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

	describe('mapLoginError', () => {
		beforeEach(() =>
			jest.spyOn(logger, 'warn').mockImplementation(() => undefined),
		);
		afterEach(() => jest.restoreAllMocks());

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

		it('never reveals that an email exists', () => {
			expect(mapLoginError({ code: 'email_exists' }).message).toBe(
				mapLoginError({ code: 'invalid_credentials' }).message,
			);
			expect(mapLoginError({ code: 'user_not_found' }).code).toBe(
				mapLoginError({ code: 'invalid_credentials' }).code,
			);
		});

		it('falls back to the provider message when there is no code', () => {
			expect(mapLoginError({ message: 'Email not confirmed' }).code).toBe(
				'EMAIL_NOT_CONFIRMED',
			);
			expect(mapLoginError({ message: 'User is banned' }).code).toBe(
				'ACCOUNT_DISABLED',
			);
		});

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

		it('logs the real supabase code', () => {
			mapLoginError({ code: 'email_not_confirmed' });
			expect(logger.warn).toHaveBeenCalledWith(
				expect.stringContaining('email_not_confirmed'),
			);
		});
	});

	describe('mapRegisterError', () => {
		beforeEach(() =>
			jest.spyOn(logger, 'warn').mockImplementation(() => undefined),
		);
		afterEach(() => jest.restoreAllMocks());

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

		it('falls back to a generic message on a 422 without one', () => {
			expect(mapRegisterError({ status: 422 }).message).toBe(
				'Password does not meet the requirements',
			);
		});

		it('tells the user the email is taken', () => {
			expect(mapRegisterError({ code: 'user_already_exists' }).message).toBe(
				'This email is already registered',
			);
		});

		it('passes the provider password message through', () => {
			expect(
				mapRegisterError({
					code: 'weak_password',
					message: 'Password should be at least 6 characters.',
				}).message,
			).toBe('Password should be at least 6 characters.');
		});

		it('hides unknown provider messages behind a generic 400', () => {
			expect(mapRegisterError({ code: 'odd' }).message).toBe(
				'Registration failed',
			);
		});

		it('passes other provider 4xx messages through', () => {
			expect(
				mapRegisterError({
					status: 400,
					message: 'Signups not allowed for this instance',
				}).message,
			).toBe('Signups not allowed for this instance');
		});

		it('passes the provider rate-limit message through', () => {
			expect(
				mapRegisterError({
					status: 429,
					message: 'Email rate limit exceeded',
				}).message,
			).toBe('Email rate limit exceeded');
		});

		it('falls back to a generic message on a 429 without one', () => {
			expect(mapRegisterError({ status: 429 }).message).toBe(
				'Too many attempts. Try again later',
			);
		});
	});

	describe('mapDeleteError', () => {
		beforeEach(() =>
			jest.spyOn(logger, 'warn').mockImplementation(() => undefined),
		);
		afterEach(() => jest.restoreAllMocks());

		it.each([
			[{ status: 429 }, 429],
			[{ status: 503 }, 503],
			[{ code: 'invalid_api_key', status: 401 }, 500],
			[{ code: 'unexpected' }, 500],
		])('maps %p to %i', (error, status) => {
			expect(mapDeleteError(error).status).toBe(status);
		});

		it('hides misconfiguration details behind a generic 500', () => {
			expect(
				mapDeleteError({ code: 'invalid_api_key', status: 401 }).message,
			).toBe('Account deletion failed');
		});
	});
});
