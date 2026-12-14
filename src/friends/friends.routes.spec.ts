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
 * EN: Wires identity plus Auth provider with each user detail.
 * ES: Conecta identidad más proveedor Auth con el detalle de cada usuario.
 * @param users EN: Map of user id to email. / ES: Mapa de id a email.
 * @returns EN: Nothing. / ES: Nada.
 */
function wireAll(
	users: Record<string, string> = { [THEM]: 'grace@example.com' },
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
	await createAuthUser(testDb.sql, '33333333-3333-4333-8333-333333333333');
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
 * EN: Seeds one friendship row with the given status.
 * ES: Inserta una fila de amistad con el estado dado.
 * @param requester EN: Id of the requester. / ES: Identificador del solicitante.
 * @param addressee EN: Id of the addressee. / ES: Identificador del destinatario.
 * @param status EN: Friendship status. / ES: Estado de amistad.
 * @returns EN: Nothing. / ES: Nada.
 */
async function seedFriendship(
	requester: string,
	addressee: string,
	status = 'pending',
): Promise<void> {
	await testDb.sql`insert into friendships
		(requester_id, addressee_id, status, created_at)
		values (${requester}, ${addressee}, ${status}, '2024-01-01T00:00:00Z')`;
}

/**
 * EN: Suites GET /api/friends.
 * ES: Suite de GET /api/friends.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/friends', () => {
	/**
	 * EN: Resets mocks and friendships before each test.
	 * ES: Reinicia dobles y amistades antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	/**
	 * EN: Returns the three groups with full profiles.
	 * ES: Devuelve los tres grupos con perfiles completos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Rejects the request without Authorization header.
	 * ES: Rechaza la petición sin cabecera Authorization.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		wireAll();

		const res = await client.get('/api/friends');

		expect(res.status).toBe(401);
		expect(apiError(res).message).toBe('Missing Authorization header');
	});
});

/**
 * EN: Suites GET /api/friends/:userId.
 * ES: Suite de GET /api/friends/:userId.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('GET /api/friends/:userId', () => {
	/**
	 * EN: Resets mocks and friendships before each test.
	 * ES: Reinicia dobles y amistades antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	/**
	 * EN: Returns the relationship with the profile.
	 * ES: Devuelve la relación con el perfil.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Rejects an invalid UUID with 400.
	 * ES: Rechaza un UUID inválido con 400.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 con un UUID inválido', async () => {
		wireAll();

		const res = await client.get('/api/friends/no-uuid').set(AUTH);

		expect(res.status).toBe(400);
		expect(apiError(res).code).toBe('BAD_REQUEST');
	});

	/**
	 * EN: Returns 404 without a relationship.
	 * ES: Devuelve 404 sin relación.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('404 sin relación', async () => {
		wireAll();

		const res = await client.get(`/api/friends/${THEM}`).set(AUTH);

		expect(res.status).toBe(404);
		expect(apiError(res).code).toBe('NOT_FOUND');
	});
});

/**
 * EN: Suites POST /api/friends.
 * ES: Suite de POST /api/friends.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/friends', () => {
	/**
	 * EN: Resets mocks and friendships before each test.
	 * ES: Reinicia dobles y amistades antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	/**
	 * EN: Creates the request with 201.
	 * ES: Crea la solicitud con 201.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Accepts a crossed incoming request with 200.
	 * ES: Acepta una entrante cruzada con 200.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Rejects self-invites with 400.
	 * ES: Rechaza invitarse a uno mismo con 400.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 al invitarse a uno mismo', async () => {
		wireAll();

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: ME });

		expect(res.status).toBe(400);
	});

	/**
	 * EN: Returns 409 when already friends or sent.
	 * ES: Devuelve 409 si ya son amigos o ya se envió.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Returns 404 with a missing target.
	 * ES: Devuelve 404 con destino inexistente.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('404 con destino inexistente', async () => {
		const missing = '55555555-5555-5555-8555-555555555555';
		wireAll({});

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: missing });

		expect(res.status).toBe(404);
	});

	/**
	 * EN: Rejects an invalid body with 400.
	 * ES: Rechaza un cuerpo inválido con 400.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 con body inválido', async () => {
		wireAll();

		const res = await client
			.post('/api/friends')
			.set(AUTH)
			.send({ friendId: 'no-uuid' });

		expect(res.status).toBe(400);
	});
});

/**
 * EN: Suites POST /api/friends/:userId/accept.
 * ES: Suite de POST /api/friends/:userId/accept.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('POST /api/friends/:userId/accept', () => {
	/**
	 * EN: Resets mocks and friendships before each test.
	 * ES: Reinicia dobles y amistades antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	/**
	 * EN: Accepts an incoming request with 200.
	 * ES: Acepta una entrante con 200.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 al aceptar una entrante', async () => {
		wireAll();
		await seedFriendship(THEM, ME, 'pending');

		const res = await client.post(`/api/friends/${THEM}/accept`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toMatchObject({
			friendship: { status: 'accepted' },
		});
	});

	/**
	 * EN: Returns 404 without an incoming pending request.
	 * ES: Devuelve 404 sin pendiente entrante.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('404 sin pendiente entrante', async () => {
		wireAll();

		const res = await client.post(`/api/friends/${THEM}/accept`).set(AUTH);

		expect(res.status).toBe(404);
	});
});

/**
 * EN: Suites DELETE /api/friends/:userId.
 * ES: Suite de DELETE /api/friends/:userId.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('DELETE /api/friends/:userId', () => {
	/**
	 * EN: Resets mocks and friendships before each test.
	 * ES: Reinicia dobles y amistades antes de cada test.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		getUser.mockReset();
		getUserById.mockReset();
		await testDb.sql`delete from friendships`;
	});

	/**
	 * EN: Always succeeds, even without a row.
	 * ES: Siempre tiene éxito, incluso sin fila.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('200 siempre, incluso sin fila', async () => {
		wireAll();
		await seedFriendship(ME, THEM, 'accepted');

		const res = await client.delete(`/api/friends/${THEM}`).set(AUTH);

		expect(res.status).toBe(200);
		expect(data(res)).toEqual({ removed: true });
		const rows = await testDb.sql`select 1 from friendships`;
		expect(rows).toHaveLength(0);
	});

	/**
	 * EN: Rejects an invalid UUID with 400.
	 * ES: Rechaza un UUID inválido con 400.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('400 con un UUID inválido', async () => {
		wireAll();

		const res = await client.delete('/api/friends/no-uuid').set(AUTH);

		expect(res.status).toBe(400);
	});

	/**
	 * EN: Rejects the request without Authorization header.
	 * ES: Rechaza la petición sin cabecera Authorization.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('401 sin cabecera Authorization', async () => {
		wireAll();

		const res = await client.delete(`/api/friends/${THEM}`);

		expect(res.status).toBe(401);
		const rows = await testDb.sql`select 1 from friendships`;
		expect(rows).toHaveLength(0);
	});
});
