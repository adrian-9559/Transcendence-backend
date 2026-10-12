import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import {
	stubProfilesTable,
	supabaseUserFixture,
} from '../testing/supabase.fixtures';
import { searchUsers } from './users.service';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
	getUserScopedClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

jest.mock('../common/logger', () => ({
	logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

const getUser = jest.fn();
const listUsers = jest.fn();

function authUser(id: string, email: string, name: string | null = null) {
	return {
		...supabaseUserFixture,
		id,
		email,
		user_metadata: name === null ? {} : { name },
	};
}

function wireDirectory(
	users: { id: string; email: string; name: string | null }[],
) {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: ME } },
		error: null,
	});
	listUsers.mockResolvedValue({
		data: {
			users: users.map((user) => authUser(user.id, user.email, user.name)),
		},
		error: null,
	});
	const admin = stubProfilesTable();
	jest.mocked(getSupabaseClient).mockReturnValue({
		auth: { getUser },
	} as never);
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		...admin.client,
		auth: { admin: { listUsers } },
	} as never);
}

describe('users.service', () => {
	beforeEach(() => {
		getUser.mockReset();
		listUsers.mockReset();
	});

	describe('searchUsers', () => {
		it('matches by name or email, case-insensitive, without self', async () => {
			wireDirectory([
				{ id: ME, email: 'ada@example.com', name: 'Ada Lovelace' },
				{ id: THEM, email: 'grace@example.com', name: 'Grace Hopper' },
				{ id: OTHER, email: 'alan@example.com', name: 'Alan Turing' },
			]);

			const byName = await searchUsers('token', { search: 'GRACE', limit: 20 });
			expect(byName.users.map((user) => user.email)).toEqual([
				'grace@example.com',
			]);

			const byEmail = await searchUsers('token', {
				search: 'alan@exam',
				limit: 20,
			});
			expect(byEmail.users.map((user) => user.email)).toEqual([
				'alan@example.com',
			]);
		});

		it('caps at limit (input already validated upstream)', async () => {
			wireDirectory([
				{ id: THEM, email: 'grace@example.com', name: 'Grace' },
				{ id: OTHER, email: 'grace2@example.com', name: 'Grace 2' },
			]);

			const result = await searchUsers('token', {
				search: 'grace',
				limit: 1,
			});

			expect(result.users).toHaveLength(1);
		});

		it('returns an empty list without matches', async () => {
			wireDirectory([{ id: ME, email: 'ada@example.com', name: 'Ada' }]);

			await expect(
				searchUsers('token', { search: 'nadie', limit: 20 }),
			).resolves.toEqual({ users: [] });
		});

		it('matches accounts without email or metadata', async () => {
			const admin = stubProfilesTable();
			getUser.mockResolvedValue({
				data: { user: { ...supabaseUserFixture, id: ME } },
				error: null,
			});
			const partialList = jest.fn().mockResolvedValue({
				data: {
					users: [
						{
							...supabaseUserFixture,
							id: THEM,
							email: null,
							user_metadata: { name: 'Grace' },
						},
						{
							...supabaseUserFixture,
							id: OTHER,
							email: 'alan@example.com',
							user_metadata: null,
						},
					],
				},
				error: null,
			});
			jest.mocked(getSupabaseClient).mockReturnValue({
				auth: { getUser },
			} as never);
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				...admin.client,
				auth: { admin: { listUsers: partialList } },
			} as never);

			const byName = await searchUsers('token', { search: 'grace', limit: 20 });
			expect(byName.users).toHaveLength(1);
			expect(byName.users[0]).toMatchObject({ email: '', name: 'Grace' });

			const byEmail = await searchUsers('token', {
				search: 'alan@exam',
				limit: 20,
			});
			expect(byEmail.users).toHaveLength(1);
			expect(byEmail.users[0]).toMatchObject({
				email: 'alan@example.com',
				name: null,
			});
		});

		it('treats a missing users array as empty', async () => {
			const admin = stubProfilesTable();
			getUser.mockResolvedValue({
				data: { user: { ...supabaseUserFixture, id: ME } },
				error: null,
			});
			const emptyList = jest.fn().mockResolvedValue({
				data: {},
				error: null,
			});
			jest.mocked(getSupabaseClient).mockReturnValue({
				auth: { getUser },
			} as never);
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				...admin.client,
				auth: { admin: { listUsers: emptyList } },
			} as never);

			await expect(
				searchUsers('token', { search: 'grace', limit: 20 }),
			).resolves.toEqual({ users: [] });
		});

		it('attaches stored settings to each match', async () => {
			wireDirectory([{ id: THEM, email: 'grace@example.com', name: 'Grace' }]);

			const result = await searchUsers('token', { search: 'grace', limit: 20 });

			expect(result.users[0]).toMatchObject({
				email: 'grace@example.com',
				name: 'Grace',
				theme: null,
				avatar: null,
			});
		});

		it('throws 503 when the provider listing fails', async () => {
			const admin = stubProfilesTable();
			getUser.mockResolvedValue({
				data: { user: { ...supabaseUserFixture, id: ME } },
				error: null,
			});
			const failingList = jest.fn().mockResolvedValue({
				data: { users: [] },
				error: { message: 'down' },
			});
			jest.mocked(getSupabaseClient).mockReturnValue({
				auth: { getUser },
			} as never);
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				...admin.client,
				auth: { admin: { listUsers: failingList } },
			} as never);

			await expect(
				searchUsers('token', { search: 'grace', limit: 20 }),
			).rejects.toMatchObject({ status: 503 });
		});
	});
});
