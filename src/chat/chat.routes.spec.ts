import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import { createAuthUser, createTestDatabase } from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';

jest.mock(
	'../supabase/supabase.client',
	/**
	 * EN: Stubs the Supabase client factories.
	 * ES: Sustituye las factorías del cliente Supabase.
	 * @returns EN: Mocked client factories. / ES: Factorías simuladas del cliente.
	 */
	() => ({
		getSupabaseClient: jest.fn(),
		getSupabaseAdminClient: jest.fn(),
		resetSupabaseClient: jest.fn(),
		pingSupabase: jest.fn(),
	}),
);

jest.mock(
	'../common/logger',
	/**
	 * EN: Stubs the shared logger.
	 * ES: Sustituye el logger compartido.
	 * @returns EN: Mocked logger levels. / ES: Niveles de log simulados.
	 */
	() => ({
		logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
	}),
);

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const MESSAGE_ID = '77777777-7777-4777-8777-777777777777';

const getUser = jest.fn();
const app = createApp();
const client = api(app);
const AUTH = { Authorization: 'Bearer access-token-abc' };

/**
 * EN: Groups the chat HTTP routes tests.
 * ES: Agrupa las pruebas de las rutas HTTP del chat.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('chat.routes', () => {
	let testDb: TestDatabase;

	/**
	 * EN: Creates the test database and its auth users once.
	 * ES: Crea la base de datos de prueba y sus usuarios una vez.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		await createAuthUser(testDb.sql, THEM);
		useTestDatabase(testDb);
	});

	/**
	 * EN: Closes the test database after the suite.
	 * ES: Cierra la base de datos de prueba tras la suite.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	afterAll(async () => {
		await closeTestDatabase();
		await testDb.close();
	});

	/**
	 * EN: Resets auth mocks and clears chat tables before each test.
	 * ES: Reinicia mocks de auth y vacía tablas del chat antes de cada prueba.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	beforeEach(async () => {
		jest.mocked(getSupabaseClient).mockReturnValue({
			auth: { getUser },
		} as never);
		getUser.mockReset();
		await testDb.sql`delete from messages`;
		await testDb.sql`delete from friendships`;
	});

	/**
	 * EN: Groups the GET messages route tests.
	 * ES: Agrupa las pruebas de la ruta GET de mensajes.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('GET /api/chat/:friendId/messages', () => {
		/**
		 * EN: Returns 401 without an Authorization header.
		 * ES: Devuelve 401 sin cabecera Authorization.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('401 sin cabecera Authorization', async () => {
			const res = await client.get(`/api/chat/${THEM}/messages`);

			expect(res.status).toBe(401);
			expect(apiError(res).message).toBe('Missing Authorization header');
		});

		/**
		 * EN: Returns 400 with an invalid UUID.
		 * ES: Devuelve 400 con un UUID inválido.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('400 con un UUID inválido', async () => {
			const res = await client.get('/api/chat/no-uuid/messages').set(AUTH);

			expect(res.status).toBe(400);
			expect(apiError(res).code).toBe('BAD_REQUEST');
		});

		/**
		 * EN: Returns 400 with an invalid query.
		 * ES: Devuelve 400 con una query inválida.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('400 con query inválida', async () => {
			getUser.mockResolvedValue({
				data: { user: { id: ME } },
				error: null,
			});

			const res = await client
				.get(`/api/chat/${THEM}/messages?limit=500`)
				.set(AUTH);

			expect(res.status).toBe(400);
			expect(apiError(res).code).toBe('BAD_REQUEST');
		});

		/**
		 * EN: Returns 200 with the history between friends.
		 * ES: Devuelve 200 con el historial entre amigos.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('200 con el historial entre amigos', async () => {
			await testDb.sql`insert into friendships
				(requester_id, addressee_id, status, created_at)
				values (${ME}, ${THEM}, 'accepted', '2024-01-01T00:00:00Z')`;
			await testDb.sql`insert into messages
				(id, sender_id, recipient_id, body, created_at)
				values (${MESSAGE_ID}, ${ME}, ${THEM}, 'hola', '2024-01-01T00:00:00Z')`;
			getUser.mockResolvedValue({
				data: { user: { id: ME } },
				error: null,
			});

			const res = await client.get(`/api/chat/${THEM}/messages`).set(AUTH);

			expect(res.status).toBe(200);
			expect(data(res)).toEqual({
				messages: [
					{
						id: MESSAGE_ID,
						from: ME,
						to: THEM,
						body: 'hola',
						at: '2024-01-01T00:00:00.000Z',
					},
				],
			});
		});

		/**
		 * EN: Returns 404 without an accepted friendship.
		 * ES: Devuelve 404 sin amistad aceptada.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('404 sin amistad aceptada', async () => {
			getUser.mockResolvedValue({
				data: { user: { id: ME } },
				error: null,
			});

			const res = await client.get(`/api/chat/${THEM}/messages`).set(AUTH);

			expect(res.status).toBe(404);
			expect(apiError(res).code).toBe('NOT_FOUND');
		});
	});

	/**
	 * EN: Groups the GET conversations route tests.
	 * ES: Agrupa las pruebas de la ruta GET de conversaciones.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	describe('GET /api/chat/conversations', () => {
		/**
		 * EN: Returns 401 without an Authorization header.
		 * ES: Devuelve 401 sin cabecera Authorization.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('401 sin cabecera Authorization', async () => {
			const res = await client.get('/api/chat/conversations');

			expect(res.status).toBe(401);
			expect(apiError(res).message).toBe('Missing Authorization header');
		});

		/**
		 * EN: Returns 200 with one row per friend even on empty threads.
		 * ES: Devuelve 200 con una fila por amigo aunque el hilo esté vacío.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		it('200 con una fila por amigo aunque el hilo esté vacío', async () => {
			await testDb.sql`insert into friendships
				(requester_id, addressee_id, status, created_at)
				values (${ME}, ${THEM}, 'accepted', '2024-01-01T00:00:00Z')`;
			getUser.mockResolvedValue({
				data: { user: { id: ME } },
				error: null,
			});
			const getUserById = jest.fn().mockResolvedValue({
				data: {
					user: {
						id: THEM,
						email: 'grace@example.com',
						user_metadata: {},
						created_at: '2024-01-01T00:00:00.000Z',
						last_sign_in_at: null,
					},
				},
				error: null,
			});
			jest.mocked(getSupabaseAdminClient).mockReturnValue({
				auth: { admin: { getUserById } },
			} as never);

			const res = await client.get('/api/chat/conversations').set(AUTH);

			expect(res.status).toBe(200);
			expect(data(res)).toEqual({
				conversations: [
					{
						peer: expect.objectContaining({
							id: THEM,
							email: 'grace@example.com',
						}),
						lastMessage: null,
					},
				],
			});
		});
	});
});
