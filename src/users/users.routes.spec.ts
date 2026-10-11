import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import {
	stubProfilesTable,
	supabaseUserFixture,
} from '../testing/supabase.fixtures';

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

const getUser = jest.fn();
const listUsers = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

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
	const admin = stubProfilesTable();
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
	jest.mocked(getSupabaseClient).mockReturnValue({
		auth: { getUser },
	} as never);
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		...admin.client,
		auth: { admin: { listUsers } },
	} as never);
}

describe('GET /api/users', () => {
	beforeEach(() => {
		getUser.mockReset();
		listUsers.mockReset();
	});

	it('401 sin cabecera Authorization', async () => {
		const res = await client.get('/api/users?search=grace');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});

	it('400 con búsqueda de menos de 2 caracteres', async () => {
		wireDirectory([]);

		const res = await client.get('/api/users?search=g').set(AUTH);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});

	it('200 con los usuarios que coinciden por nombre o email', async () => {
		wireDirectory([
			{ id: ME, email: 'ada@example.com', name: 'Ada' },
			{ id: THEM, email: 'grace@example.com', name: 'Grace Hopper' },
			{
				id: '33333333-3333-4333-8333-333333333333',
				email: 'alan@example.com',
				name: 'Alan',
			},
		]);

		const res = await client.get('/api/users?search=++grace++').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			users: [expect.objectContaining({ email: 'grace@example.com' })],
		});
	});

	it('200 con lista vacía sin resultados, nunca 404', async () => {
		wireDirectory([
			{ id: ME, email: 'ada@example.com', name: 'Ada' },
			{ id: THEM, email: 'grace@example.com', name: 'Grace' },
		]);

		const res = await client.get('/api/users?search=nadie-aqui').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ users: [] });
	});

	it('excluye siempre al propio usuario', async () => {
		wireDirectory([{ id: ME, email: 'ada@example.com', name: 'Ada' }]);

		const res = await client.get('/api/users?search=ada').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ users: [] });
	});

	it('503 si el proveedor falla al listar', async () => {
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

		const res = await client.get('/api/users?search=grace').set(AUTH);

		expect(res.status).toBe(503);
	});
});
