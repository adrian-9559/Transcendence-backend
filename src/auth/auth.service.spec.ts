import { logger } from '../common/logger';
import {
	supabaseSessionFixture,
	supabaseUserFixture,
} from '../testing/supabase.fixtures';
import { getSupabaseClient } from '../supabase/supabase.client';
import {
	getCurrentUser,
	login,
	mapAuthError,
	toPublicUser,
	toSession,
} from './auth.service';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

const signInWithPassword = jest.fn();
const getUser = jest.fn();

describe('auth.service', () => {
	beforeEach(() => {
		process.env = {
			...process.env,
			SUPABASE_URL: 'https://test.supabase.co',
			SUPABASE_ANON_KEY: 'test-key',
		};
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { signInWithPassword, getUser },
		} as never);
		signInWithPassword.mockReset();
		getUser.mockReset();
	});

	describe('login', () => {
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
	});

	describe('getCurrentUser', () => {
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
			const user = toPublicUser(supabaseUserFixture) as Record<string, unknown>;
			expect(Object.keys(user).sort()).toEqual([
				'createdAt',
				'email',
				'id',
				'lastSignInAt',
			]);
			expect(user.app_metadata).toBeUndefined();
			expect(user.raw_app_meta_data).toBeUndefined();
		});

		it('maps a missing email to an empty string', () => {
			const user = toPublicUser({
				...supabaseUserFixture,
				email: undefined,
			});
			expect(user.email).toBe('');
		});

		it('maps a missing last sign-in to null', () => {
			const user = toPublicUser({
				...supabaseUserFixture,
				last_sign_in_at: undefined,
			});
			expect(user.lastSignInAt).toBeNull();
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

	describe('mapAuthError', () => {
		beforeEach(() =>
			jest.spyOn(logger, 'warn').mockImplementation(() => undefined),
		);
		afterEach(() => jest.restoreAllMocks());

		it.each([
			[{ code: 'invalid_credentials' }, 401],
			[{ code: 'user_not_found' }, 401],
			[{ code: 'email_exists' }, 401],
			[{ code: 'email_not_confirmed' }, 403],
			[{ code: 'too_many_requests' }, 429],
			[{ status: 429 }, 429],
			[{ status: 503 }, 503],
			[{}, 401],
		])('maps %p to %i', (error, status) => {
			expect(mapAuthError(error).status).toBe(status);
		});

		it('never reveals that an email exists', () => {
			expect(mapAuthError({ code: 'email_exists' }).message).toBe(
				mapAuthError({ code: 'invalid_credentials' }).message,
			);
		});

		it('logs the real supabase code', () => {
			mapAuthError({ code: 'email_not_confirmed' });
			expect(logger.warn).toHaveBeenCalledWith(
				expect.stringContaining('email_not_confirmed'),
			);
		});
	});
});
