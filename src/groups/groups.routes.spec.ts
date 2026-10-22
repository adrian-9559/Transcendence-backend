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
const OTHER = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';

const getUser = jest.fn();
const getUserById = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

function authUser(id: string, email: string) {
	return { ...supabaseUserFixture, id, email, user_metadata: {} };
}

/** Cambia la identidad del portador (resuelve `fetchAuthUser`). */
function actAs(userId: string) {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: userId } },
		error: null,
	});
}

/** Identidad válida + proveedor Auth con el detalle de cada usuario. */
function wireAll(
	users: Record<string, string> = {
		[ME]: 'ada@example.com',
		[THEM]: 'grace@example.com',
	},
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
	await createAuthUser(testDb.sql, OTHER);
	useTestDatabase(testDb);
});

afterAll(async () => {
	await closeTestDatabase();
	await testDb.close();
});

beforeEach(async () => {
	await testDb.sql`delete from group_members`;
	await testDb.sql`delete from groups`;
	await testDb.sql`delete from messages`;
});

/** Crea el grupo y sus miembros, como si ya existieran. */
async function seedGroup(members: string[] = [ME, THEM]): Promise<void> {
	await testDb.sql`insert into groups (id, name, created_by, created_at)
		values (${GROUP}, 'Equipo', ${ME}, '2024-01-01T00:00:00Z')`;
	for (const member of members) {
		await testDb.sql`insert into group_members (group_id, user_id)
			values (${GROUP}, ${member})`;
	}
}

describe('POST /api/groups', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('201 con el grupo y sus miembros', async () => {
		wireAll();

		const res = await client
			.post('/api/groups')
			.set(AUTH)
			.send({ name: 'Equipo', memberIds: [THEM] });

		expect(res.status).toBe(201);
		expect(data(res)).toMatchObject({
			name: 'Equipo',
			members: [
				expect.objectContaining({ email: 'ada@example.com' }),
				expect.objectContaining({ email: 'grace@example.com' }),
			],
		});
	});

	it('400 sin invitados, con nombre vacío o con UUID malo', async () => {
		wireAll();

		for (const body of [
			{ name: 'Equipo', memberIds: [] },
			{ name: '   ', memberIds: [THEM] },
			{ name: 'Equipo', memberIds: ['no-uuid'] },
			{ name: 'Equipo' },
		]) {
			const res = await client.post('/api/groups').set(AUTH).send(body);

			expect(res.status).toBe(400);
			expect(apiError(res).code).toBe('BAD_REQUEST');
		}
	});

	it('401 sin cabecera Authorization', async () => {
		wireAll();

		const res = await client
			.post('/api/groups')
			.send({ name: 'Equipo', memberIds: [THEM] });

		expect(res.status).toBe(401);
	});
});

describe('GET /api/groups', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 con los grupos y sus miembros', async () => {
		wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		await seedGroup();

		const res = await client.get('/api/groups').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			groups: [
				expect.objectContaining({
					id: GROUP,
					members: expect.arrayContaining([
						expect.objectContaining({ email: 'grace@example.com' }),
					]),
				}),
			],
		});
	});

	it('200 con lista vacía sin grupos', async () => {
		wireAll();

		const res = await client.get('/api/groups').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ groups: [] });
	});
});

describe('POST /api/groups/:groupId/members', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 con el grupo actualizado', async () => {
		wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
			[OTHER]: 'alan@example.com',
		});
		await seedGroup([ME]);

		const res = await client
			.post(`/api/groups/${GROUP}/members`)
			.set(AUTH)
			.send({ userId: OTHER });

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ id: GROUP });
	});

	it('404 si no soy miembro, 400 con UUID malo', async () => {
		wireAll();
		await seedGroup([THEM]);

		const forbidden = await client
			.post(`/api/groups/${GROUP}/members`)
			.set(AUTH)
			.send({ userId: THEM });
		expect(forbidden.status).toBe(404);

		const badId = await client
			.post('/api/groups/no-uuid/members')
			.set(AUTH)
			.send({ userId: THEM });
		expect(badId.status).toBe(400);
	});
});

describe('DELETE /api/groups/:groupId/members/:userId', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 al sacar a un miembro', async () => {
		wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		await seedGroup();

		const res = await client
			.delete(`/api/groups/${GROUP}/members/${THEM}`)
			.set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ removed: true });
	});

	it('404 si no soy miembro, 400 con UUID malo', async () => {
		wireAll();
		await seedGroup([THEM]);

		const forbidden = await client
			.delete(`/api/groups/${GROUP}/members/${THEM}`)
			.set(AUTH);
		expect(forbidden.status).toBe(404);

		const badId = await client
			.delete('/api/groups/no-uuid/members/no-uuid')
			.set(AUTH);
		expect(badId.status).toBe(400);
	});
});

describe('GET /api/groups/:groupId/messages', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 con el historial en ascendente', async () => {
		wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		await seedGroup();
		await testDb.sql`insert into messages
			(id, sender_id, group_id, body, created_at) values
			('55555555-5555-4555-8555-555555555555', ${ME}, ${GROUP}, 'primero', '2024-01-01T00:00:00Z'),
			('66666666-6666-4666-8666-666666666666', ${THEM}, ${GROUP}, 'segundo', '2024-01-02T00:00:00Z')`;

		const res = await client.get(`/api/groups/${GROUP}/messages`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({
			messages: [
				expect.objectContaining({ body: 'primero', to: GROUP }),
				expect.objectContaining({ body: 'segundo', to: GROUP }),
			],
		});
	});

	it('404 si no soy miembro, 400 con UUID malo, 401 sin token', async () => {
		wireAll();
		await seedGroup([THEM]);

		const forbidden = await client
			.get(`/api/groups/${GROUP}/messages`)
			.set(AUTH);
		expect(forbidden.status).toBe(404);

		const badId = await client.get('/api/groups/no-uuid/messages').set(AUTH);
		expect(badId.status).toBe(400);

		wireAll();
		const noAuth = await client.get(`/api/groups/${GROUP}/messages`);
		expect(noAuth.status).toBe(401);
	});
});

describe('DELETE /api/groups/:groupId', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('200 al borrar el grupo siendo el administrador', async () => {
		wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		await seedGroup();

		const res = await client.delete(`/api/groups/${GROUP}`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ deleted: true });
	});

	it('403 si soy miembro pero no el administrador', async () => {
		wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		actAs(THEM);
		await seedGroup();

		const res = await client.delete(`/api/groups/${GROUP}`).set(AUTH);

		expect(res.status).toBe(403);
		expect(apiError(res).code).toBe('FORBIDDEN');
	});

	it('404 si no soy miembro, 400 con UUID malo, 401 sin token', async () => {
		wireAll();
		actAs(THEM);
		await seedGroup([ME]);

		const forbidden = await client.delete(`/api/groups/${GROUP}`).set(AUTH);
		expect(forbidden.status).toBe(404);

		const badId = await client.delete('/api/groups/no-uuid').set(AUTH);
		expect(badId.status).toBe(400);

		wireAll();
		const noAuth = await client.delete(`/api/groups/${GROUP}`);
		expect(noAuth.status).toBe(401);
	});
});
