import {
	getSupabaseAdminClient,
	getSupabaseClient,
	getUserScopedClient,
} from '../supabase/supabase.client';
import {
	stubProfilesTable,
	supabaseUserFixture,
	type ProfilesTableStub,
} from '../testing/supabase.fixtures';
import {
	acceptFriend,
	addFriend,
	getFriendship,
	listFriends,
	removeFriend,
} from './friends.service';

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
const getUserById = jest.fn();

function authUser(id: string, email: string, name: string | null = null) {
	return {
		...supabaseUserFixture,
		id,
		email,
		user_metadata: name === null ? {} : { name },
	};
}

/** Usuarios de Auth que devuelve el admin por id. */
function wireAdmin(
	users: Record<string, { email: string; name: string | null }>,
) {
	getUserById.mockImplementation((id: string) => {
		const found = users[id];
		if (!found) {
			return Promise.resolve({
				data: { user: null },
				error: { message: 'no' },
			});
		}
		return Promise.resolve({
			data: { user: authUser(id, found.email, found.name) },
			error: null,
		});
	});
}

/**
 * Sin red: clientes stub con la cadena PostgREST. El proveedor Auth
 * responde detrás de `getUser` (identidad) y `getUserById` (detalle).
 */
describe('friends.service', () => {
	let scoped: ProfilesTableStub;
	let admin: ProfilesTableStub;

	beforeEach(() => {
		scoped = stubProfilesTable();
		admin = stubProfilesTable();
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		jest.mocked(getUserScopedClient).mockReturnValue(scoped.client as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
			...admin.client,
			auth: { admin: { getUserById } },
		} as never);
		getUser.mockReset();
		getUserById.mockReset();
		getUser.mockResolvedValue({
			data: { user: { ...supabaseUserFixture, id: ME } },
			error: null,
		});
		wireAdmin({
			[ME]: { email: 'ada@example.com', name: null },
			[THEM]: { email: 'grace@example.com', name: 'Grace' },
			[OTHER]: { email: 'alan@example.com', name: null },
		});
	});

	function row(requester: string, addressee: string, status = 'pending') {
		return {
			requester_id: requester,
			addressee_id: addressee,
			status,
			created_at: '2024-01-01T00:00:00.000Z',
		};
	}

	describe('listFriends', () => {
		it('partitions accepted, incoming and outgoing with full profiles', async () => {
			scoped.setOrResult({
				data: [
					row(ME, THEM, 'accepted'),
					row(OTHER, ME, 'pending'),
					row(ME, '44444444-4444-4444-8444-444444444444', 'pending'),
				],
				error: null,
			});
			wireAdmin({
				[ME]: { email: 'ada@example.com', name: null },
				[THEM]: { email: 'grace@example.com', name: 'Grace' },
				[OTHER]: { email: 'alan@example.com', name: null },
				['44444444-4444-4444-8444-444444444444']: {
					email: 'katherine@example.com',
					name: 'Katherine',
				},
			});

			const result = await listFriends('token');

			expect(result.friends.map((user) => user.email)).toEqual([
				'grace@example.com',
			]);
			expect(result.incoming.map((user) => user.email)).toEqual([
				'alan@example.com',
			]);
			expect(result.outgoing.map((user) => user.email)).toEqual([
				'katherine@example.com',
			]);
			expect(result.friends[0]).toMatchObject({ name: 'Grace' });
		});

		it('throws 500 when a friend profile cannot be resolved', async () => {
			scoped.setOrResult({
				data: [row(ME, THEM, 'accepted')],
				error: null,
			});
			getUserById.mockResolvedValue({
				data: { user: null },
				error: { message: 'gone' },
			});

			await expect(listFriends('token')).rejects.toMatchObject({
				status: 500,
			});
		});

		it('returns empty groups without friends', async () => {
			scoped.setOrResult({ data: [], error: null });

			await expect(listFriends('token')).resolves.toEqual({
				friends: [],
				incoming: [],
				outgoing: [],
			});
			expect(getUserById).not.toHaveBeenCalled();
		});
	});

	describe('getFriendship', () => {
		it('returns the relationship with the friend profile', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: row(ME, THEM, 'accepted'),
				error: null,
			});

			const result = await getFriendship('token', THEM);

			expect(result.friendship).toEqual({
				status: 'accepted',
				createdAt: '2024-01-01T00:00:00.000Z',
			});
			expect(result.friend.email).toBe('grace@example.com');
		});

		it('throws 404 without a relationship', async () => {
			scoped.maybeSingle.mockResolvedValue({ data: null, error: null });

			await expect(getFriendship('token', THEM)).rejects.toMatchObject({
				status: 404,
			});
		});
	});

	describe('addFriend', () => {
		it('throws 400 when befriending yourself', async () => {
			await expect(addFriend('token', ME)).rejects.toMatchObject({
				status: 400,
			});
		});

		it('creates a pending request with 201', async () => {
			scoped.maybeSingle.mockResolvedValue({ data: null, error: null });
			scoped.single.mockResolvedValue({
				data: row(ME, THEM, 'pending'),
				error: null,
			});

			const { response, created } = await addFriend('token', THEM);

			expect(created).toBe(true);
			expect(response.friendship.status).toBe('pending');
			expect(response.friend.email).toBe('grace@example.com');
		});

		it('throws 404 when the target does not exist', async () => {
			const missing = '55555555-5555-5555-8555-555555555555';
			scoped.maybeSingle.mockResolvedValue({ data: null, error: null });
			wireAdmin({
				[ME]: { email: 'ada@example.com', name: null },
			});

			await expect(addFriend('token', missing)).rejects.toMatchObject({
				status: 404,
			});
		});

		it('throws 409 when already friends', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: row(ME, THEM, 'accepted'),
				error: null,
			});

			await expect(addFriend('token', THEM)).rejects.toMatchObject({
				status: 409,
			});
		});

		it('throws 409 when the request is already outgoing', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: row(ME, THEM, 'pending'),
				error: null,
			});

			await expect(addFriend('token', THEM)).rejects.toMatchObject({
				status: 409,
			});
		});

		it('accepts an incoming request directly with 200', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: row(THEM, ME, 'pending'),
				error: null,
			});
			scoped.single.mockResolvedValue({
				data: row(THEM, ME, 'accepted'),
				error: null,
			});

			const { response, created } = await addFriend('token', THEM);

			expect(created).toBe(false);
			expect(response.friendship.status).toBe('accepted');
		});
	});

	describe('acceptFriend', () => {
		it('accepts an incoming request', async () => {
			scoped.maybeSingle.mockResolvedValue({
				data: row(THEM, ME, 'pending'),
				error: null,
			});
			scoped.single.mockResolvedValue({
				data: row(THEM, ME, 'accepted'),
				error: null,
			});

			const result = await acceptFriend('token', THEM);

			expect(result.friendship.status).toBe('accepted');
			expect(result.friend.email).toBe('grace@example.com');
		});

		it.each([
			['sin fila', null],
			['ya aceptada', row(ME, THEM, 'accepted')],
			['saliente en vez de entrante', row(ME, THEM, 'pending')],
		])('throws 404 cuando la solicitud es %s', async (_label, stored) => {
			scoped.maybeSingle.mockResolvedValue({ data: stored, error: null });

			await expect(acceptFriend('token', THEM)).rejects.toMatchObject({
				status: 404,
			});
		});
	});

	describe('removeFriend', () => {
		it('always returns success', async () => {
			scoped.setOrResult({ data: null, error: null });

			await expect(removeFriend('token', THEM)).resolves.toEqual({
				removed: true,
			});
		});
	});
});
