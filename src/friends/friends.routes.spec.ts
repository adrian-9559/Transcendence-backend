import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';

jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	getSupabaseAdminClient: jest.fn(),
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

/** Identidad válida + proveedor Auth con el detalle de cada usuario. */
function wireAll(
	users: Record<string, string> = { [THEM]: 'grace@example.com' },
) {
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
	jest.mocked(getSupabaseAdminClient).mockReturnValue({
		auth: { admin: { getUserById } },
	} as never);
}

/**
 * Base de datos de test: **PGlite** (Postgres de verdad, con la RLS
 * de producción). El proveedor Auth es lo único que va doble.
 */
let testDb: TestDatabase;

beforeAll(async () => {
	testDb = await createTestDatabase();
	await createAuthUser(testDb.sql, ME);
	await createAuthUser(testDb.sql, THEM);
	await createAuthUser(testDb.sql, '33333333-3333-4333-8333-333333333333');
	useTestDatabase(testDb);
});

afterAll(async () => {
	await closeTestDatabase();
	await testDb.close();
});

async function seedFriendship(
	requester: string,
	addressee: string,
	status = 'pending',
): Promise<void> {
	await testDb.sql`insert into friendships
		(requester_id, addressee_id, status, created_at)
		values (${requester}, ${addressee}, ${status}, '2024-01-01T00:00:00Z')`;
}

describe('GET /api/friends', () => {
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	it('200 con los tres grupos y perfiles completos', async () => {
		wireAll({
			[THEM]: 'grace@example.com',
			['33333333-3333-4333-8333-333333333333']: 'alan@example.com',
		});
		await seedFriendship(ME, THEM, 'accepted');
		await seedFriendship('33333333-3333-4333-8333-333333333333', ME, 'pending');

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
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	it('200 con la relación y el perfil', async () => {
		wireAll();
		await seedFriendship(ME, THEM, 'accepted');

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
		wireAll();

		const res = await client.get(`/api/friends/${THEM}`).set(AUTH);

		expect(res.status).toBe(404);
		expect(apiError(res).code).toBe('NOT_FOUND');
	});
});

describe('POST /api/friends', () => {
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	it('201 al crear la solicitud', async () => {
		wireAll();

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
		wireAll();
		await seedFriendship(THEM, ME, 'pending');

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
		wireAll();
		await seedFriendship(ME, THEM, 'accepted');

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: THEM });

		expect(res.status).toBe(409);
		expect(apiError(res).code).toBe('CONFLICT');
	});

	it('404 con destino inexistente', async () => {
		const missing = '55555555-5555-5555-8555-555555555555';
		wireAll({});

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
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	it('200 al aceptar una entrante', async () => {
		wireAll();
		await seedFriendship(THEM, ME, 'pending');

		const res = await client.post(`/api/friends/${THEM}/accept`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			friendship: { status: 'accepted' },
		});
	});

	it('404 sin pendiente entrante', async () => {
		wireAll();

		const res = await client.post(`/api/friends/${THEM}/accept`).set(AUTH);

		expect(res.status).toBe(404);
	});
});

describe('DELETE /api/friends/:userId', () => {
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	it('200 siempre, incluso sin fila', async () => {
		wireAll();
		await seedFriendship(ME, THEM, 'accepted');

		const res = await client.delete(`/api/friends/${THEM}`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ removed: true });
		const rows = await testDb.sql`select 1 from friendships`;
		expect(rows).toHaveLength(0);
	});

	it('400 con un UUID inválido', async () => {
		wireAll();

		const res = await client.delete('/api/friends/no-uuid').set(AUTH);

		expect(res.status).toBe(400);
	});

	it('401 sin cabecera Authorization', async () => {
		wireAll();

		const res = await client.delete(`/api/friends/${THEM}`);

		expect(res.status).toBe(401);
		const rows = await testDb.sql`select 1 from friendships`;
		expect(rows).toHaveLength(0);
	});
});
