import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
	getUserScopedClient,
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
const getUserById = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

function authUser(id: string, email: string) {
	return { ...supabaseUserFixture, id, email, user_metadata: {} };
}

/** Identidad válida + clientes stub (amistades y admin con detalle). */
function wireAll(
	users: Record<string, string> = { [THEM]: 'grace@example.com' },
) {
	const scoped = stubProfilesTable();
	const admin = stubProfilesTable();
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: ME } },
		error: null,
	});
	getUserById.mockImplementation((id: string) => {
		const email = users[id];
		if (email === undefined) {
			return Promise.resolve({
				data: { user: null },
				error: { message: 'no' },
			});
		}
		return Promise.resolve({
			data: { user: authUser(id, email) },
			error: null,
		});
	});
	jest.mocked(getSupabaseClient).mockReturnValue({
		auth: { getUser },
	} as never);
	jest.mocked(getUserScopedClient).mockReturnValue(scoped.client as never);
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		...admin.client,
		auth: { admin: { getUserById } },
	} as never);
	return { scoped, admin };
}

function row(requester: string, addressee: string, status = 'pending') {
	return {
		requester_id: requester,
		addressee_id: addressee,
		status,
		created_at: '2024-01-01T00:00:00.000Z',
	};
}

describe('GET /api/friends', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 con los tres grupos y perfiles completos', async () => {
		const { scoped } = wireAll({
			[THEM]: 'grace@example.com',
			['33333333-3333-4333-8333-333333333333']: 'alan@example.com',
		});
		scoped.setOrResult({
			data: [
				row(ME, THEM, 'accepted'),
				row('33333333-3333-4333-8333-333333333333', ME, 'pending'),
			],
			error: null,
		});

		const res = await client.get('/api/friends').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			friends: [expect.objectContaining({ email: 'grace@example.com' })],
			incoming: [expect.objectContaining({ email: 'alan@example.com' })],
			outgoing: [],
		});
	});

	it('401 sin cabecera Authorization', async () => {
		wireAll();

		const res = await client.get('/api/friends');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});
});

describe('GET /api/friends/:userId', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 con la relación y el perfil', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({
			data: row(ME, THEM, 'accepted'),
			error: null,
		});

		const res = await client.get(`/api/friends/${THEM}`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			friendship: { status: 'accepted', createdAt: '2024-01-01T00:00:00.000Z' },
			friend: expect.objectContaining({ email: 'grace@example.com' }),
		});
	});

	it('400 con un UUID inválido', async () => {
		wireAll();

		const res = await client.get('/api/friends/no-uuid').set(AUTH);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});

	it('404 sin relación', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({ data: null, error: null });

		const res = await client.get(`/api/friends/${THEM}`).set(AUTH);

		expect(res.status).toBe(404);
		expect(apiError(res).code).toBe('NOT_FOUND');
	});
});

describe('POST /api/friends', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('201 al crear la solicitud', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({ data: null, error: null });
		scoped.single.mockResolvedValue({
			data: row(ME, THEM, 'pending'),
			error: null,
		});

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: THEM });

		expect(res.status).toBe(201);
		expect(data(res)).toMatchObject({
			friendship: { status: 'pending' },
		});
	});

	it('200 al aceptar una entrante cruzada', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({
			data: row(THEM, ME, 'pending'),
			error: null,
		});
		scoped.single.mockResolvedValue({
			data: row(THEM, ME, 'accepted'),
			error: null,
		});

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: THEM });

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			friendship: { status: 'accepted' },
		});
	});

	it('400 al invitarse a uno mismo', async () => {
		wireAll();

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: ME });

		expect(res.status).toBe(400);
	});

	it('409 si ya son amigos o ya se envió', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({
			data: row(ME, THEM, 'accepted'),
			error: null,
		});

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: THEM });

		expect(res.status).toBe(409);
		expect(apiError(res).code).toBe('CONFLICT');
	});

	it('404 con destino inexistente', async () => {
		const missing = '55555555-5555-5555-8555-555555555555';
		const { scoped } = wireAll({});
		scoped.maybeSingle.mockResolvedValue({ data: null, error: null });

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: missing });

		expect(res.status).toBe(404);
	});

	it('400 con body inválido', async () => {
		wireAll();

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: 'no-uuid' });

		expect(res.status).toBe(400);
	});
});

describe('POST /api/friends/:userId/accept', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 al aceptar una entrante', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({
			data: row(THEM, ME, 'pending'),
			error: null,
		});
		scoped.single.mockResolvedValue({
			data: row(THEM, ME, 'accepted'),
			error: null,
		});

		const res = await client.post(`/api/friends/${THEM}/accept`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			friendship: { status: 'accepted' },
		});
	});

	it('404 sin pendiente entrante', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({ data: null, error: null });

		const res = await client.post(`/api/friends/${THEM}/accept`).set(AUTH);

		expect(res.status).toBe(404);
	});
});

describe('DELETE /api/friends/:userId', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 siempre, incluso sin fila', async () => {
		const { scoped } = wireAll();
		scoped.setOrResult({ data: null, error: null });

		const res = await client.delete(`/api/friends/${THEM}`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ removed: true });
		expect(scoped.remove).toHaveBeenCalled();
	});

	it('400 con un UUID inválido', async () => {
		wireAll();

		const res = await client.delete('/api/friends/no-uuid').set(AUTH);

		expect(res.status).toBe(400);
	});

	it('401 sin cabecera Authorization', async () => {
		const { scoped } = wireAll();

		const res = await client.delete(`/api/friends/${THEM}`);

		expect(res.status).toBe(401);
		expect(scoped.from).not.toHaveBeenCalled();
	});
});
