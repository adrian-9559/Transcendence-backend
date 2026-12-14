import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import { supabaseUserFixture } from '../testing/supabase.fixtures';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';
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
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

jest.mock('../common/logger', () => ({
	logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const FOURTH = '44444444-4444-4444-8444-444444444444';
const MISSING = '55555555-5555-5555-8555-555555555555';

const getUser = jest.fn();
const getUserById = jest.fn();

/**
 * EN: Builds an auth user fixture with optional display name.
 * ES: Construye un usuario de Auth con nombre opcional.
 * @param id EN: User id. / ES: Identificador del usuario.
 * @param email EN: User email. / ES: Email del usuario.
 * @param name EN: Display name or null. / ES: Nombre visible o nulo.
 * @returns EN: Auth user object. / ES: Objeto de usuario Auth.
 */
function authUser(id: string, email: string, name: string | null = null) {
	return {
		...supabaseUserFixture,
		id,
		email,
		user_metadata: name === null ? {} : { name },
	};
}

/**
 * EN: Wires Auth admin users returned by id.
 * ES: Conecta usuarios admin de Auth devueltos por id.
 * @param users EN: Map of user id to email and name. / ES: Mapa de id a email y nombre.
 * @returns EN: Nothing. / ES: Nada.
 */
function wireAdmin(
	users: Record<string, { email: string; name: string | null }>,
) {
	getUserById.mockImplementation(
		/**
		 * EN: Resolves one user id into its auth fixture or an error.
		 * ES: Resuelve un id en su fixture de Auth o un error.
		 * @param id EN: User id to resolve. / ES: Identificador a resolver.
		 * @returns EN: Auth result promise. / ES: Promesa con resultado Auth.
		 */
		(id: string) => {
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
		},
	);
}

/**
 * Sin red: la base de datos es **PGlite** (Postgres de verdad) y el
 * proveedor Auth responde detrás de `getUser` (identidad) y
 * `getUserById` (detalle). La RLS es la de producción.
 */
/**
 * EN: Suites the friends service with PGlite and mocked Auth.
 * ES: Suite del servicio de amigos con PGlite y Auth simulado.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('friends.service', () => {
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
		await createAuthUser(testDb.sql, FOURTH);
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
	 * EN: Resets mocks, wires Auth and cleans friendships.
	 * ES: Reinicia dobles, conecta Auth y limpia amistades.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		jest.mocked(getSupabaseAdminClient).mockReturnValue({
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
			[FOURTH]: { email: 'katherine@example.com', name: 'Katherine' },
		});
		await testDb.sql`delete from friendships`;
	});

	/**
	 * EN: Seeds one friendship row with the given status.
	 * ES: Inserta una fila de amistad con el estado dado.
	 * @param requester EN: Id of the requester. / ES: Identificador del solicitante.
	 * @param addressee EN: Id of the addressee. / ES: Identificador del destinatario.
	 * @param status EN: Friendship status. / ES: Estado de amistad.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	async function seed(
		requester: string,
		addressee: string,
		status = 'pending',
	): Promise<void> {
		await testDb.sql`insert into friendships
			(requester_id, addressee_id, status, created_at)
			values (${requester}, ${addressee}, ${status}, '2024-01-01T00:00:00Z')`;
	}

	/**
	 * EN: Suites listFriends.
	 * ES: Suite de listFriends.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('listFriends', () => {
		/**
		 * EN: Partitions accepted, incoming and outgoing with full profiles.
		 * ES: Separa aceptados, entrantes y salientes con perfiles completos.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('partitions accepted, incoming and outgoing with full profiles', async () => {
			await seed(ME, THEM, 'accepted');
			await seed(OTHER, ME, 'pending');
			await seed(ME, FOURTH, 'pending');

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

		/**
		 * EN: Throws 500 when a friend profile cannot be resolved.
		 * ES: Lanza 500 cuando un perfil no se puede resolver.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 500 when a friend profile cannot be resolved', async () => {
			await seed(ME, THEM, 'accepted');
			getUserById.mockResolvedValue({
				data: { user: null },
				error: { message: 'gone' },
			});

			await expect(listFriends('token')).rejects.toMatchObject({
				status: 500,
			});
		});

		/**
		 * EN: Returns empty groups without friends.
		 * ES: Devuelve grupos vacíos sin amigos.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns empty groups without friends', async () => {
			await expect(listFriends('token')).resolves.toEqual({
				friends: [],
				incoming: [],
				outgoing: [],
			});
			expect(getUserById).not.toHaveBeenCalled();
		});
	});

	/**
	 * EN: Suites getFriendship.
	 * ES: Suite de getFriendship.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('getFriendship', () => {
		/**
		 * EN: Returns the relationship with the friend profile.
		 * ES: Devuelve la relación con el perfil del amigo.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('returns the relationship with the friend profile', async () => {
			await seed(ME, THEM, 'accepted');

			const result = await getFriendship('token', THEM);

			expect(result.friendship).toEqual({
				status: 'accepted',
				createdAt: '2024-01-01T00:00:00.000Z',
			});
			expect(result.friend.email).toBe('grace@example.com');
		});

		/**
		 * EN: Throws 404 without a relationship.
		 * ES: Lanza 404 sin relación.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 404 without a relationship', async () => {
			await expect(getFriendship('token', THEM)).rejects.toMatchObject({
				status: 404,
			});
		});
	});

	/**
	 * EN: Suites addFriend.
	 * ES: Suite de addFriend.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('addFriend', () => {
		/**
		 * EN: Throws 400 when befriending yourself.
		 * ES: Lanza 400 al invitarse a uno mismo.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 400 when befriending yourself', async () => {
			await expect(addFriend('token', ME)).rejects.toMatchObject({
				status: 400,
			});
		});

		/**
		 * EN: Creates a pending request.
		 * ES: Crea una solicitud pendiente.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('creates a pending request with 201', async () => {
			const { response, created } = await addFriend('token', THEM);

			expect(created).toBe(true);
			expect(response.friendship.status).toBe('pending');
			expect(response.friend.email).toBe('grace@example.com');
		});

		/**
		 * EN: Throws 404 when the target does not exist.
		 * ES: Lanza 404 cuando el destino no existe.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 404 when the target does not exist', async () => {
			wireAdmin({ [ME]: { email: 'ada@example.com', name: null } });

			await expect(addFriend('token', MISSING)).rejects.toMatchObject({
				status: 404,
			});
		});

		/**
		 * EN: Throws 409 when already friends.
		 * ES: Lanza 409 si ya son amigos.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 409 when already friends', async () => {
			await seed(ME, THEM, 'accepted');

			await expect(addFriend('token', THEM)).rejects.toMatchObject({
				status: 409,
			});
		});

		/**
		 * EN: Throws 409 when the request is already outgoing.
		 * ES: Lanza 409 cuando la solicitud ya es saliente.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('throws 409 when the request is already outgoing', async () => {
			await seed(ME, THEM, 'pending');

			await expect(addFriend('token', THEM)).rejects.toMatchObject({
				status: 409,
			});
		});

		/**
		 * EN: Accepts an incoming request directly.
		 * ES: Acepta directamente una solicitud entrante.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('accepts an incoming request directly with 200', async () => {
			await seed(THEM, ME, 'pending');

			const { response, created } = await addFriend('token', THEM);

			expect(created).toBe(false);
			expect(response.friendship.status).toBe('accepted');
		});
	});

	/**
	 * EN: Suites acceptFriend.
	 * ES: Suite de acceptFriend.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('acceptFriend', () => {
		/**
		 * EN: Accepts an incoming request.
		 * ES: Acepta una solicitud entrante.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('accepts an incoming request', async () => {
			await seed(THEM, ME, 'pending');

			const result = await acceptFriend('token', THEM);

			expect(result.friendship.status).toBe('accepted');
			expect(result.friend.email).toBe('grace@example.com');
		});

		/**
		 * EN: Documents the 404 cases for acceptFriend.
		 * ES: Documenta los casos 404 de acceptFriend.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it.each([
			['sin fila', null],
			['ya aceptada', 'accepted'],
			['saliente en vez de entrante', 'pending'],
		])(
			'throws 404 cuando la solicitud es %s',
			/**
			 * EN: Checks one 404 case for acceptFriend.
			 * ES: Comprueba un caso 404 de acceptFriend.
			 * @param _label EN: Case label. / ES: Etiqueta del caso.
			 * @param status EN: Seeded status or null. / ES: Estado sembrado o nulo.
			 * @returns EN: Nothing. / ES: Nada.
			 */
			async (_label, status) => {
				if (status) await seed(ME, THEM, status);

				await expect(acceptFriend('token', THEM)).rejects.toMatchObject({
					status: 404,
				});
			},
		);
	});

	/**
	 * EN: Suites removeFriend.
	 * ES: Suite de removeFriend.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('removeFriend', () => {
		/**
		 * EN: Always returns success.
		 * ES: Siempre devuelve éxito.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('always returns success', async () => {
			await expect(removeFriend('token', THEM)).resolves.toEqual({
				removed: true,
			});
		});

		/**
		 * EN: Deletes the friendship row.
		 * ES: Borra la fila de amistad.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('deletes the row', async () => {
			await seed(ME, THEM, 'accepted');

			await removeFriend('token', THEM);

			const rows = await testDb.sql`select 1 from friendships`;
			expect(rows).toHaveLength(0);
		});
	});
});
