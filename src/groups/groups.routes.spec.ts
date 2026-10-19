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
const GROUP = '44444444-4444-4444-8444-444444444444';

const getUser = jest.fn();
const getUserById = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

function authUser(id: string, email: string) {
	return { ...supabaseUserFixture, id, email, user_metadata: {} };
}

function groupRow() {
	return {
		id: GROUP,
		name: 'Equipo',
		created_by: ME,
		created_at: '2024-01-01T00:00:00.000Z',
	};
}

/** Cambia la identidad del portador (resuelve `fetchAuthUser`). */
function actAs(userId: string) {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: userId } },
		error: null,
	});
}

/** Identidad válida + clientes stub (grupo y admin con detalle). */
function wireAll(
	users: Record<string, string> = {
		[ME]: 'ada@example.com',
		[THEM]: 'grace@example.com',
	},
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

describe('POST /api/groups', () => {
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	it('201 con el grupo y sus miembros', async () => {
		const { scoped, admin } = wireAll();
		scoped.single.mockResolvedValue({ data: groupRow(), error: null });
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});
		admin.setEqResult({
			data: [{ user_id: ME }, { user_id: THEM }],
			error: null,
		});

		const res = await client
			.post('/api/groups')
			.set(AUTH)
			.send({ name: 'Equipo', memberIds: [THEM] });

		expect(res.status).toBe(201);
		expect(data(res)).toMatchObject({
			id: GROUP,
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
		const { scoped, admin } = wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		scoped.setEqResult({ data: [{ group_id: GROUP }], error: null });
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});
		admin.setEqResult({
			data: [{ user_id: ME }, { user_id: THEM }],
			error: null,
		});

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
		const { scoped } = wireAll();
		scoped.setEqResult({ data: [], error: null });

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
		const { scoped, admin } = wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
			['33333333-3333-4333-8333-333333333333']: 'alan@example.com',
		});
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});
		admin.setEqResult({
			data: [
				{ user_id: ME },
				{ user_id: '33333333-3333-4333-8333-333333333333' },
			],
			error: null,
		});

		const res = await client
			.post(`/api/groups/${GROUP}/members`)
			.set(AUTH)
			.send({ userId: '33333333-3333-4333-8333-333333333333' });

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({ id: GROUP });
	});

	it('404 si no soy miembro, 400 con UUID malo', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});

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
		const { scoped, admin } = wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});
		admin.setEqResult({
			data: [{ user_id: ME }, { user_id: THEM }],
			error: null,
		});

		const res = await client
			.delete(`/api/groups/${GROUP}/members/${THEM}`)
			.set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ removed: true });
	});

	it('404 si no soy miembro, 400 con UUID malo', async () => {
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});

		const forbidden = await client
			.delete(`/api/groups/${GROUP}/members/${THEM}`)
			.set(AUTH);
		expect(forbidden.status).toBe(404);

		const badId = await client
			.delete(`/api/groups/${GROUP}/members/no-uuid`)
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
		const { scoped, admin } = wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});
		admin.setEqResult({
			data: [{ user_id: ME }, { user_id: THEM }],
			error: null,
		});
		scoped.limit.mockResolvedValue({
			data: [
				{
					id: '66666666-6666-4666-8666-666666666666',
					sender_id: THEM,
					recipient_id: null,
					group_id: GROUP,
					body: 'segundo',
					created_at: '2024-01-02T00:00:00.000Z',
				},
				{
					id: '55555555-5555-4555-8555-555555555555',
					sender_id: ME,
					recipient_id: null,
					group_id: GROUP,
					body: 'primero',
					created_at: '2024-01-01T00:00:00.000Z',
				},
			],
			error: null,
		});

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
		const { scoped } = wireAll();
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});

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
		const { scoped, admin } = wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});
		admin.setEqResult({
			data: [{ user_id: ME }, { user_id: THEM }],
			error: null,
		});

		const res = await client.delete(`/api/groups/${GROUP}`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ deleted: true });
	});

	it('403 si soy miembro pero no el administrador', async () => {
		const { scoped, admin } = wireAll({
			[ME]: 'ada@example.com',
			[THEM]: 'grace@example.com',
		});
		actAs(THEM);
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});
		admin.setEqResult({
			data: [{ user_id: ME }, { user_id: THEM }],
			error: null,
		});

		const res = await client.delete(`/api/groups/${GROUP}`).set(AUTH);

		expect(res.status).toBe(403);
		expect(apiError(res).code).toBe('FORBIDDEN');
	});

	it('404 si no soy miembro, 400 con UUID malo, 401 sin token', async () => {
		const { scoped, admin } = wireAll();
		actAs(THEM);
		scoped.maybeSingle.mockResolvedValue({
			data: groupRow(),
			error: null,
		});
		admin.setEqResult({ data: [{ user_id: ME }], error: null });

		const forbidden = await client.delete(`/api/groups/${GROUP}`).set(AUTH);
		expect(forbidden.status).toBe(404);

		const badId = await client.delete('/api/groups/no-uuid').set(AUTH);
		expect(badId.status).toBe(400);

		wireAll();
		const noAuth = await client.delete(`/api/groups/${GROUP}`);
		expect(noAuth.status).toBe(401);
	});
});
