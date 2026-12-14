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

/**
 * EN: Builds an auth user fixture with the given id and email.
 * ES: Construye un usuario de Auth con el id y email dados.
 * @param id EN: User id. / ES: Identificador del usuario.
 * @param email EN: User email. / ES: Email del usuario.
 * @returns EN: Auth user object. / ES: Objeto de usuario Auth.
 */
function authUser(id: string, email: string) {
	return { ...supabaseUserFixture, id, email, user_metadata: {} };
}

/**
 * EN: Switches the bearer identity resolved by fetchAuthUser.
 * ES: Cambia la identidad del portador que resuelve fetchAuthUser.
 * @param userId EN: Id of the user to act as. / ES: Identificador del usuario a suplantar.
 * @returns EN: Nothing. / ES: Nada.
 */
function actAs(userId: string) {
	getUser.mockResolvedValue({
		data: { user: { ...supabaseUserFixture, id: userId } },
		error: null,
	});
}

/**
 * EN: Wires identity plus Auth provider with each user detail.
 * ES: Conecta identidad más proveedor Auth con el detalle de cada usuario.
 * @param users EN: Map of user id to email. / ES: Mapa de id a email.
 * @returns EN: Nothing. / ES: Nada.
 */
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
	getUserById.mockImplementation(
		/**
		 * EN: Resolves one user id into its auth fixture or an error.
		 * ES: Resuelve un id en su fixture de Auth o un error.
		 * @param id EN: User id to resolve. / ES: Identificador a resolver.
		 * @returns EN: Auth result promise. / ES: Promesa con resultado Auth.
		 */
		(id: string) => {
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
		},
	);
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

/**
 * EN: Creates the test database with auth users once.
 * ES: Crea la base de datos de test con usuarios una vez.
 * @returns EN: Nothing. / ES: Nada.
 */
beforeAll(async () => {
	testDb = await createTestDatabase();
	await createAuthUser(testDb.sql, ME);
	await createAuthUser(testDb.sql, THEM);
	await createAuthUser(testDb.sql, OTHER);
	useTestDatabase(testDb);
});

/**
 * EN: Closes the test database.
 * ES: Cierra la base de datos de test.
 * @returns EN: Nothing. / ES: Nada.
 */
afterAll(async () => {
	await closeTestDatabase();
	await testDb.close();
});

/**
 * EN: Cleans group tables before each test.
 * ES: Limpia tablas de grupos antes de cada test.
 * @returns EN: Nothing. / ES: Nada.
 */
beforeEach(async () => {
	await testDb.sql`delete from group_members`;
	await testDb.sql`delete from groups`;
	await testDb.sql`delete from messages`;
});

/**
 * EN: Seeds the group with its members as if they existed.
 * ES: Inserta el grupo y sus miembros como si ya existieran.
 * @param members EN: Member ids to seed. / ES: Identificadores a insertar.
 * @returns EN: Nothing. / ES: Nada.
 */
async function seedGroup(members: string[] = [ME, THEM]): Promise<void> {
	await testDb.sql`insert into groups (id, name, created_by, created_at)
		values (${GROUP}, 'Equipo', ${ME}, '2024-01-01T00:00:00Z')`;
	for (const member of members) {
		await testDb.sql`insert into group_members (group_id, user_id)
			values (${GROUP}, ${member})`;
	}
}

/**
 * EN: Suites POST /api/groups.
 * ES: Suite de POST /api/groups.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/groups', () => {
	/**
	 * EN: Resets Auth mocks before each test.
	 * ES: Reinicia dobles de Auth antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	/**
	 * EN: Creates the group with its members and 201.
	 * ES: Crea el grupo con sus miembros y 201.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Rejects bad invites, names or UUIDs with 400.
	 * ES: Rechaza invitados, nombres o UUID malos con 400.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Rejects the request without Authorization header.
	 * ES: Rechaza la petición sin cabecera Authorization.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		wireAll();

		const res = await client
			.post('/api/groups')
			.send({ name: 'Equipo', memberIds: [THEM] });

		expect(res.status).toBe(401);
	});
});

/**
 * EN: Suites GET /api/groups.
 * ES: Suite de GET /api/groups.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/groups', () => {
	/**
	 * EN: Resets Auth mocks before each test.
	 * ES: Reinicia dobles de Auth antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	/**
	 * EN: Returns the groups with their members.
	 * ES: Devuelve los grupos con sus miembros.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Returns an empty list without groups.
	 * ES: Devuelve lista vacía sin grupos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 con lista vacía sin grupos', async () => {
		wireAll();

		const res = await client.get('/api/groups').set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ groups: [] });
	});
});

/**
 * EN: Suites POST /api/groups/:groupId/members.
 * ES: Suite de POST /api/groups/:groupId/members.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/groups/:groupId/members', () => {
	/**
	 * EN: Resets Auth mocks before each test.
	 * ES: Reinicia dobles de Auth antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	/**
	 * EN: Returns the updated group.
	 * ES: Devuelve el grupo actualizado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Returns 404 for non-members and 400 for bad UUIDs.
	 * ES: Devuelve 404 si no soy miembro y 400 con UUID malo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

/**
 * EN: Suites DELETE /api/groups/:groupId/members/:userId.
 * ES: Suite de DELETE /api/groups/:groupId/members/:userId.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('DELETE /api/groups/:groupId/members/:userId', () => {
	/**
	 * EN: Resets Auth mocks before each test.
	 * ES: Reinicia dobles de Auth antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	/**
	 * EN: Removes a member with 200.
	 * ES: Saca a un miembro con 200.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Returns 404 for non-members and 400 for bad UUIDs.
	 * ES: Devuelve 404 si no soy miembro y 400 con UUID malo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

/**
 * EN: Suites GET /api/groups/:groupId/messages.
 * ES: Suite de GET /api/groups/:groupId/messages.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/groups/:groupId/messages', () => {
	/**
	 * EN: Resets Auth mocks before each test.
	 * ES: Reinicia dobles de Auth antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	/**
	 * EN: Returns history in ascending order.
	 * ES: Devuelve el historial en ascendente.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Returns 404 for non-members, 400 for bad UUID and 401 without token.
	 * ES: Devuelve 404 si no soy miembro, 400 con UUID malo y 401 sin token.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

/**
 * EN: Suites DELETE /api/groups/:groupId.
 * ES: Suite de DELETE /api/groups/:groupId.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('DELETE /api/groups/:groupId', () => {
	/**
	 * EN: Resets Auth mocks before each test.
	 * ES: Reinicia dobles de Auth antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(() => {
		getUser.mockReset();
		getUserById.mockReset();
	});

	/**
	 * EN: Deletes the group as admin with 200.
	 * ES: Borra el grupo como admin con 200.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Returns 403 for non-admin members.
	 * ES: Devuelve 403 si es miembro pero no admin.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Returns 404 for non-members, 400 for bad UUID and 401 without token.
	 * ES: Devuelve 404 si no soy miembro, 400 con UUID malo y 401 sin token.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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
